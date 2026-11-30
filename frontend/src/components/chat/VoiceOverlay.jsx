/**
 * VoiceOverlay — Full-duplex ChatGPT-Voice-style Conversation Mode for Knowly.
 *
 * State machine: 'idle' | 'listening' | 'thinking' | 'speaking'
 *
 * How it works:
 * 1. User taps "Start conversation" -> unlocks browser audio playback on the click gesture.
 * 2. Listening: MediaRecorder + VAD (ignores <0.4s noise, stops after ~1.5s silence),
 *    with real-time mic RMS level driving the animated orb.
 * 3. Transcribe: POST /api/voice/transcribe (Gemini STT, with Browser SpeechRecognition fallback).
 * 4. Thinking: Sends text to the same Gemini + RAG + YouTube chat flow (`voice_mode: true`).
 * 5. Speaking: Cleans text, splits into <=180-char sentences, speaks sentence-by-sentence
 *    via Browser speechSynthesis (waiting for `voiceschanged`).
 * 6. Barge-in & loop: Speaking over the assistant stops audio + clears queue, then listens again.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  AudioLines,
  Bot,
  Captions,
  CaptionsOff,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Settings2,
  Volume2,
  X,
} from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { cleanTextForSpeech, splitIntoSpeechChunks } from '@/lib/voiceText'
import { Button } from '@/components/ui/Button'

const STORAGE_KEY = 'knowly_voice_settings'
const SILENCE_MS = 1500
const MIN_SPEECH_MS = 600
const COOLDOWN_MS = 800
const SPEECH_RMS_THRESHOLD = 0.025
const BARGE_IN_RMS_THRESHOLD = 0.085
const SLOW_SERVER_MS = 4000

function loadVoiceSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      return {
        sttEngine: parsed.sttEngine === 'browser' ? 'browser' : 'gemini',
        ttsEngine: parsed.ttsEngine === 'browser' ? 'browser' : 'gemini',
      }
    }
  } catch {
    // ignore corrupted localStorage
  }
  return { sttEngine: 'gemini', ttsEngine: 'gemini' }
}

function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

function pickSupportedAudioMime() {
  if (typeof MediaRecorder === 'undefined') return { mimeType: '', ext: 'webm' }
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
    { mimeType: 'audio/mp4', ext: 'mp4' },
    { mimeType: 'audio/wav', ext: 'wav' },
  ]
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c
  }
  return { mimeType: '', ext: 'webm' }
}

/** Wait for browser TTS voices to load (`voiceschanged`) and pick an English voice. */
function getBrowserVoice() {
  return new Promise(resolve => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      resolve(null)
      return
    }
    const pick = list =>
      list.find(v => v.lang.startsWith('en') && v.localService) ||
      list.find(v => v.lang.startsWith('en')) ||
      list[0] ||
      null

    const existing = window.speechSynthesis.getVoices()
    if (existing.length > 0) {
      resolve(pick(existing))
      return
    }

    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged)
      resolve(pick(window.speechSynthesis.getVoices()))
    }
    const onVoicesChanged = () => done()
    window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged)
    setTimeout(done, 1500)
  })
}

export function VoiceOverlay({ open, onClose, onSendVoiceMessage }) {
  const [settings, setSettings] = useState(loadVoiceSettings)
  const [showSettings, setShowSettings] = useState(false)
  const [showCaptions, setShowCaptions] = useState(true)
  const [muted, setMuted] = useState(false)

  // status: 'idle' | 'listening' | 'thinking' | 'speaking'
  const [status, setStatus] = useState('idle')
  const [audioLevel, setAudioLevel] = useState(0)
  const [transcript, setTranscript] = useState('')
  const [assistantPreview, setAssistantPreview] = useState('')
  const [notice, setNotice] = useState(null)
  const [errorState, setErrorState] = useState(null)
  const [wakingUp, setWakingUp] = useState(false)

  const activeRef = useRef(false)
  const statusRef = useRef('idle')
  const mutedRef = useRef(false)
  const settingsRef = useRef(settings)

  const mediaStreamRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const recognitionRef = useRef(null)
  const audioCtxRef = useRef(null)
  const rafRef = useRef(null)
  const currentAudioRef = useRef(null)
  const ttsAbortRef = useRef(null)
  const bargeInStopRef = useRef(null)
  const speechQueueCancelledRef = useRef(false)
  const activeUtteranceRef = useRef(null)
  const slowTimerRef = useRef(null)
  const inFlightVoiceRef = useRef(false)
  const lastRequestAtRef = useRef(0)
  const lastAudioSigRef = useRef('')

  const updateSettings = useCallback(updater => {
    setSettings(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater
      settingsRef.current = next
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }, [])

  const updateStatus = next => {
    statusRef.current = next
    setStatus(next)
    if (next !== 'listening') setAudioLevel(0)
  }

  const startSlowTimer = () => {
    clearTimeout(slowTimerRef.current)
    setWakingUp(false)
    slowTimerRef.current = setTimeout(() => {
      if (activeRef.current) setWakingUp(true)
    }, SLOW_SERVER_MS)
  }

  const stopSlowTimer = () => {
    clearTimeout(slowTimerRef.current)
    setWakingUp(false)
  }

  /* ── Cleanup helpers ─────────────────────────────────────────────────────── */
  const stopAudioMonitor = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {})
      audioCtxRef.current = null
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach(t => t.stop())
      mediaStreamRef.current = null
    }
    setAudioLevel(0)
  }, [])

  const stopListening = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.onstop = null
        mediaRecorderRef.current.stop()
      } catch {
        // ignore
      }
    }
    mediaRecorderRef.current = null

    if (recognitionRef.current) {
      try {
        recognitionRef.current.onend = null
        recognitionRef.current.onerror = null
        recognitionRef.current.stop()
      } catch {
        // ignore
      }
      recognitionRef.current = null
    }
    stopAudioMonitor()
  }, [stopAudioMonitor])

  const stopSpeaking = useCallback(() => {
    speechQueueCancelledRef.current = true
    ttsAbortRef.current?.abort()
    ttsAbortRef.current = null

    if (currentAudioRef.current) {
      currentAudioRef.current.pause()
      currentAudioRef.current.src = ''
      currentAudioRef.current = null
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel()
    }
    bargeInStopRef.current?.()
    bargeInStopRef.current = null
  }, [])

  const stopAll = useCallback(() => {
    stopSlowTimer()
    stopListening()
    stopSpeaking()
  }, [stopListening, stopSpeaking])

  /* ── Barge-in mic watcher while assistant is speaking ────────────────────── */
  const startBargeInMonitor = useCallback(async onBargeIn => {
    if (!navigator.mediaDevices?.getUserMedia || mutedRef.current) return () => {}
    let stopped = false
    let stream = null
    let ctx = null
    let raf = null

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (stopped || !activeRef.current) {
        stream.getTracks().forEach(t => t.stop())
        return () => {}
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext
      ctx = new AudioCtx()
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      source.connect(analyser)
      const data = new Float32Array(analyser.fftSize)

      let loudFrames = 0
      const startedAt = Date.now()
      const check = () => {
        if (stopped || statusRef.current !== 'speaking' || mutedRef.current) return
        // Give 600ms grace period so initial speaker output doesn't self-interrupt
        if (Date.now() - startedAt > 600) {
          analyser.getFloatTimeDomainData(data)
          let sum = 0
          for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
          const rms = Math.sqrt(sum / data.length)

          if (rms > BARGE_IN_RMS_THRESHOLD) {
            loudFrames += 1
            if (loudFrames >= 8) {
              onBargeIn()
              return
            }
          } else {
            loudFrames = 0
          }
        }
        raf = requestAnimationFrame(check)
      }
      raf = requestAnimationFrame(check)
    } catch {
      // Barge-in mic unavailable; ignore silently
    }

    return () => {
      stopped = true
      if (raf) cancelAnimationFrame(raf)
      if (ctx) ctx.close().catch(() => {})
      if (stream) stream.getTracks().forEach(t => t.stop())
    }
  }, [])

  /* ── Browser SpeechSynthesis sentence-by-sentence ────────────────────────── */
  const speakWithBrowser = useCallback(async text => {
    const chunks = splitIntoSpeechChunks(text, 180)
    if (!chunks.length || typeof window === 'undefined' || !window.speechSynthesis) return

    const voice = await getBrowserVoice()
    // Only cancel if something is actively queued, then wait 60ms so Chrome doesn't swallow the next speak()
    if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
      window.speechSynthesis.cancel()
      await new Promise(r => setTimeout(r, 60))
    }

    for (const chunk of chunks) {
      if (speechQueueCancelledRef.current || !activeRef.current) break
      await new Promise(resolve => {
        let settled = false
        let safetyTimer = null
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(safetyTimer)
          if (activeUtteranceRef.current === utter) activeUtteranceRef.current = null
          resolve()
        }

        const utter = new SpeechSynthesisUtterance(chunk)
        // Hold strong ref so Chromium doesn't garbage-collect the utterance mid-speech
        activeUtteranceRef.current = utter
        if (voice) utter.voice = voice
        utter.volume = 1.0
        utter.rate = 1.0
        utter.pitch = 1.0
        utter.onend = finish
        utter.onerror = finish

        // Safety timeout in case Chrome drops onend
        safetyTimer = setTimeout(finish, Math.max(5000, chunk.length * 130))

        window.speechSynthesis.resume()
        console.info('[Voice] play started (browser)')
        window.speechSynthesis.speak(utter)
      })
    }
    console.info('[Voice] play ended (browser)')
  }, [])

  /* ── Play a single WAV blob ──────────────────────────────────────────────── */
  const playWavBlob = useCallback(blob => {
    return new Promise(resolve => {
      if (speechQueueCancelledRef.current) {
        resolve()
        return
      }
      const url = URL.createObjectURL(blob)
      const audio = new Audio(url)
      currentAudioRef.current = audio

      const cleanup = () => {
        URL.revokeObjectURL(url)
        if (currentAudioRef.current === audio) currentAudioRef.current = null
        resolve()
      }
      audio.onended = cleanup
      audio.onerror = cleanup
      console.info('[Voice] play started (gemini)')
      audio.play().catch(cleanup)
    }).then(() => {
      console.info('[Voice] play ended (gemini)')
    })
  }, [])

  const startListeningRef = useRef(null)

  /* ── Speak reply (Gemini TTS with prefetch + Browser speechSynthesis fallback) */
  const speakReply = useCallback(
    async replyText => {
      if (!activeRef.current || !replyText) {
        if (activeRef.current) startListeningRef.current?.()
        return
      }

      speechQueueCancelledRef.current = false
      updateStatus('speaking')
      setAssistantPreview(cleanTextForSpeech(replyText))

      bargeInStopRef.current = await startBargeInMonitor(() => {
        stopSpeaking()
        if (activeRef.current && !mutedRef.current) {
          setTimeout(() => startListeningRef.current?.(), 150)
        } else {
          updateStatus('idle')
        }
      })

      try {
        if (settingsRef.current.ttsEngine === 'gemini') {
          const chunks = splitIntoSpeechChunks(replyText, 180)
          if (chunks.length > 0) {
            const abortCtrl = new AbortController()
            ttsAbortRef.current = abortCtrl

            const safeSynthesize = chunk =>
              api.synthesizeSpeech(chunk, abortCtrl.signal).then(
                blob => ({ blob, error: null }),
                error => ({ blob: null, error })
              )

            startSlowTimer()
            let nextPromise = safeSynthesize(chunks[0])

            for (let i = 0; i < chunks.length; i++) {
              if (speechQueueCancelledRef.current || !activeRef.current) break

              const currentPromise = nextPromise
              if (i + 1 < chunks.length && !speechQueueCancelledRef.current) {
                nextPromise = safeSynthesize(chunks[i + 1])
              }

              const { blob: wavBlob, error: err } = await currentPromise
              stopSlowTimer()

              if (err) {
                if (err.name === 'AbortError' || speechQueueCancelledRef.current) break

                console.warn('[Voice] speak request error:', err.status, err.message)
                updateSettings(s => ({ ...s, ttsEngine: 'browser' }))
                setNotice(
                  err.status === 429
                    ? 'Gemini voice limit reached, using backup voice.'
                    : 'Gemini voice unavailable, using backup voice.'
                )
                await speakWithBrowser(chunks.slice(i).join(' '))
                break
              }

              console.info('[Voice] speak request status: 200 (WAV bytes:', wavBlob.size, ')')
              await playWavBlob(wavBlob)
            }
          }
        } else {
          await speakWithBrowser(replyText)
        }
      } finally {
        stopSlowTimer()
        bargeInStopRef.current?.()
        bargeInStopRef.current = null
        ttsAbortRef.current = null
      }

      if (activeRef.current && !speechQueueCancelledRef.current) {
        if (!mutedRef.current) {
          setTimeout(() => startListeningRef.current?.(), 150)
        } else {
          updateStatus('idle')
        }
      }
    },
    [playWavBlob, speakWithBrowser, startBargeInMonitor, stopSpeaking]
  )

  /* ── Submit recognized text to Gemini + RAG + YouTube ────────────────────── */
  const submitSpokenText = useCallback(
    async text => {
      const clean = (text || '').trim()
      if (!clean || !activeRef.current) {
        if (activeRef.current && !mutedRef.current) startListeningRef.current?.()
        return
      }

      setTranscript(clean)
      setErrorState(null)
      updateStatus('thinking')
      startSlowTimer()
      inFlightVoiceRef.current = true

      try {
        console.info('[Voice] chat sent:', clean)
        const reply = await onSendVoiceMessage(clean)
        stopSlowTimer()
        console.info('[Voice] answer complete (chars:', reply?.length ?? 0, ')')
        if (!activeRef.current) return
        if (reply) {
          await speakReply(reply)
        } else if (!mutedRef.current) {
          startListeningRef.current?.()
        } else {
          updateStatus('idle')
        }
      } catch (err) {
        stopSlowTimer()
        console.warn('[Voice] chat error:', err.message)
        setErrorState({
          message: err.message || 'Network error while generating response.',
          canRetry: true,
        })
        updateStatus('idle')
      } finally {
        inFlightVoiceRef.current = false
        lastRequestAtRef.current = Date.now()
      }
    },
    [onSendVoiceMessage, speakReply]
  )

  /* ── Browser SpeechRecognition fallback ──────────────────────────────────── */
  const listenWithBrowser = useCallback(() => {
    if (mutedRef.current || !activeRef.current) {
      updateStatus('idle')
      return
    }
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setErrorState({
        message: 'Speech recognition is not supported in this browser.',
        canRetry: false,
      })
      updateStatus('idle')
      return
    }

    setErrorState(null)
    updateStatus('listening')
    setTranscript('')
    const recognition = new Ctor()
    recognition.lang = 'en-US'
    recognition.interimResults = true
    recognition.maxAlternatives = 1
    recognitionRef.current = recognition

    let finalTranscript = ''
    recognition.onresult = event => {
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const part = event.results[i][0].transcript
        if (event.results[i].isFinal) finalTranscript += part + ' '
        else interim += part
      }
      setTranscript((finalTranscript + interim).trim())
    }

    recognition.onerror = event => {
      if (event?.error === 'no-speech' || event?.error === 'aborted') return
      if (event?.error === 'network') {
        setNotice('Browser speech recognition requires internet access.')
      } else if (event?.error === 'not-allowed' || event?.error === 'service-not-allowed') {
        setErrorState({
          message: 'Microphone permission denied. Please allow mic access and retry.',
          canRetry: true,
        })
      }
      if (activeRef.current && statusRef.current === 'listening') {
        updateStatus('idle')
      }
    }

    recognition.onend = () => {
      recognitionRef.current = null
      if (!activeRef.current || mutedRef.current) return
      const spoken = finalTranscript.trim()
      if (spoken) {
        submitSpokenText(spoken)
      } else if (statusRef.current === 'listening' && settingsRef.current.sttEngine === 'browser') {
        setTimeout(() => {
          if (activeRef.current && statusRef.current === 'listening' && !mutedRef.current) {
            startListeningRef.current?.()
          }
        }, 250)
      }
    }

    try {
      console.info('[Voice] recording started (browser)')
      recognition.start()
    } catch {
      updateStatus('idle')
    }
  }, [submitSpokenText])

  /* ── Gemini STT: MediaRecorder + VAD (min 0.6s speech, 1.5s silence) ─────── */
  const listenWithGemini = useCallback(async () => {
    if (mutedRef.current || !activeRef.current) {
      updateStatus('idle')
      return
    }
    // Never run MediaRecorder -> /api/voice/transcribe if user selected Browser STT
    if (settingsRef.current.sttEngine !== 'gemini') {
      listenWithBrowser()
      return
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      updateSettings(s => ({ ...s, sttEngine: 'browser' }))
      setNotice('Microphone recording unsupported — switched to Browser recognition.')
      listenWithBrowser()
      return
    }

    setErrorState(null)
    updateStatus('listening')
    setTranscript('')

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      if (!activeRef.current || mutedRef.current || settingsRef.current.sttEngine !== 'gemini') {
        stream.getTracks().forEach(t => t.stop())
        updateStatus('idle')
        return
      }
      mediaStreamRef.current = stream

      const { mimeType, ext } = pickSupportedAudioMime()
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream)
      mediaRecorderRef.current = recorder

      let chunks = []
      let speechStartedAt = 0
      let lastSpeechAt = 0
      let hasValidSpeech = false
      let peakRms = 0

      recorder.ondataavailable = e => {
        if (e.data && e.data.size > 0) chunks.push(e.data)
      }

      recorder.onstop = async () => {
        stopAudioMonitor()
        mediaRecorderRef.current = null
        const capturedChunks = chunks
        chunks = []

        if (!activeRef.current || mutedRef.current) {
          updateStatus('idle')
          return
        }
        // Guard: if user switched to Browser STT while recording, never call /api/voice/transcribe
        if (settingsRef.current.sttEngine !== 'gemini') {
          listenWithBrowser()
          return
        }

        const blob = new Blob(capturedChunks, { type: mimeType || 'audio/webm' })
        const audioSig = `${blob.size}:${Math.round(peakRms * 1000)}`
        console.info('[Voice] recording stopped (bytes:', blob.size, 'validSpeech:', hasValidSpeech, 'peakRms:', peakRms.toFixed(3), ')')

        // Ignore noise <0.6s, empty audio, in-flight overlap, cooldown, or duplicate audio
        if (
          !hasValidSpeech ||
          blob.size < 1500 ||
          inFlightVoiceRef.current ||
          Date.now() - lastRequestAtRef.current < COOLDOWN_MS ||
          audioSig === lastAudioSigRef.current
        ) {
          startListeningRef.current?.()
          return
        }

        lastAudioSigRef.current = audioSig
        inFlightVoiceRef.current = true
        updateStatus('thinking')
        startSlowTimer()
        try {
          console.info('[Voice] transcribe -> POST /api/voice/transcribe')
          const res = await api.transcribeAudio(blob, `voice.${ext}`)
          stopSlowTimer()
          inFlightVoiceRef.current = false
          lastRequestAtRef.current = Date.now()
          console.info('[Voice] transcribe status: 200 (chars:', res?.text?.length ?? 0, ')')
          if (!activeRef.current) return
          if (res?.text) {
            await submitSpokenText(res.text)
          } else {
            startListeningRef.current?.()
          }
        } catch (err) {
          stopSlowTimer()
          inFlightVoiceRef.current = false
          lastRequestAtRef.current = Date.now()
          console.warn('[Voice] transcribe error:', err.status, err.message)
          updateSettings(s => ({ ...s, sttEngine: 'browser' }))
          setNotice(
            err.status === 429
              ? 'Gemini voice limit reached, using backup voice.'
              : 'Server STT unavailable, using backup voice.'
          )
          if (activeRef.current && !mutedRef.current) {
            setTimeout(() => {
              if (activeRef.current) listenWithBrowser()
            }, 150)
          }
        }
      }

      const AudioCtx = window.AudioContext || window.webkitAudioContext
      const ctx = new AudioCtx()
      audioCtxRef.current = ctx
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      source.connect(analyser)
      const pcm = new Float32Array(analyser.fftSize)

      const monitorSilence = () => {
        if (!activeRef.current || recorder.state !== 'recording' || mutedRef.current) return
        analyser.getFloatTimeDomainData(pcm)
        let sum = 0
        for (let i = 0; i < pcm.length; i++) sum += pcm[i] * pcm[i]
        const rms = Math.sqrt(sum / pcm.length)
        if (rms > peakRms) peakRms = rms
        setAudioLevel(Math.min(1, rms * 8))

        const now = Date.now()
        if (rms > SPEECH_RMS_THRESHOLD) {
          if (!speechStartedAt) speechStartedAt = now
          lastSpeechAt = now
          if (now - speechStartedAt >= MIN_SPEECH_MS) {
            hasValidSpeech = true
          }
        } else if (hasValidSpeech && now - lastSpeechAt >= SILENCE_MS) {
          recorder.stop()
          return
        } else if (speechStartedAt && !hasValidSpeech && now - speechStartedAt >= 900) {
          speechStartedAt = 0
        }
        rafRef.current = requestAnimationFrame(monitorSilence)
      }

      console.info('[Voice] recording started (gemini)')
      recorder.start(250)
      rafRef.current = requestAnimationFrame(monitorSilence)
    } catch (err) {
      const name = err?.name || ''
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        setErrorState({
          message: 'No microphone found. Please connect a microphone and retry.',
          canRetry: true,
        })
      } else {
        setErrorState({
          message: 'Microphone permission denied. Allow access in browser settings and retry.',
          canRetry: true,
        })
      }
      updateStatus('idle')
    }
  }, [listenWithBrowser, stopAudioMonitor, submitSpokenText])

  const startListening = useCallback(() => {
    if (!activeRef.current || mutedRef.current) return
    if (settingsRef.current.sttEngine === 'gemini') {
      listenWithGemini()
    } else {
      listenWithBrowser()
    }
  }, [listenWithBrowser, listenWithGemini])

  startListeningRef.current = startListening

  /* ── Mute / Unmute toggle ────────────────────────────────────────────────── */
  const toggleMute = useCallback(() => {
    setMuted(prev => {
      const next = !prev
      mutedRef.current = next
      if (next) {
        stopListening()
        if (statusRef.current === 'listening') updateStatus('idle')
      } else if (statusRef.current === 'idle' && activeRef.current) {
        startListening()
      }
      return next
    })
  }, [startListening, stopListening])

  /* ── Keyboard shortcuts (Space = mute/unmute, Esc = End) & tab/page cleanup */
  useEffect(() => {
    if (!open) return

    const onKeyDown = e => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      } else if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'BUTTON'].includes(e.target?.tagName)) {
        e.preventDefault()
        toggleMute()
      }
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        stopAll()
        updateStatus('idle')
      }
    }

    const onBeforeUnload = () => stopAll()

    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('beforeunload', onBeforeUnload)
    }
  }, [open, onClose, stopAll, toggleMute])

  /* ── Open / Close lifecycle ──────────────────────────────────────────────── */
  useEffect(() => {
    if (open) {
      activeRef.current = true
      mutedRef.current = false
      setMuted(false)
      setNotice(null)
      setErrorState(null)
      setTranscript('')
      setAssistantPreview('')
      startListening()
    } else {
      activeRef.current = false
      stopAll()
      updateStatus('idle')
    }
    return () => {
      activeRef.current = false
      stopAll()
    }
  }, [open, startListening, stopAll])

  if (!open) return null

  const sttBadge = settings.sttEngine === 'gemini' ? 'Gemini STT' : 'Browser STT'
  const ttsBadge = settings.ttsEngine === 'gemini' ? 'Gemini voice' : 'Browser voice'

  const handleOrbClick = () => {
    if (status === 'speaking') {
      stopSpeaking()
      if (!mutedRef.current) setTimeout(() => startListening(), 150)
      else updateStatus('idle')
    } else if (status === 'listening') {
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop()
      } else if (recognitionRef.current) {
        recognitionRef.current.stop()
      }
    } else if (status === 'idle' && !mutedRef.current) {
      startListening()
    }
  }

  const orbScale =
    status === 'listening' ? 1 + audioLevel * 0.22 : status === 'speaking' ? 1.06 : 1

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Knowly Conversation Mode"
      className="fixed inset-0 z-50 flex flex-col bg-bg/95 backdrop-blur-md animate-fade-in"
    >
      {/* ── Top bar ───────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between px-4 sm:px-6 h-14 border-b border-border/60 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-accent-subtle flex items-center justify-center shrink-0">
            <Bot size={15} className="text-accent" aria-hidden="true" />
          </div>
          <span className="text-sm font-semibold text-text-primary hidden xs:inline">
            Conversation
          </span>
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-medium bg-bg-muted border border-border text-text-secondary truncate">
            {sttBadge} · {ttsBadge}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={() => setShowCaptions(c => !c)}
            aria-label={showCaptions ? 'Hide captions' : 'Show captions'}
            title={showCaptions ? 'Hide captions' : 'Show captions'}
          >
            {showCaptions ? <Captions size={15} /> : <CaptionsOff size={15} />}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={() => setShowSettings(s => !s)}
            aria-label="Voice Settings"
            aria-expanded={showSettings}
            title="Voice Settings"
          >
            <Settings2 size={15} />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label="Close Conversation Mode"
          >
            <X size={16} />
          </Button>
        </div>
      </div>

      {/* ── Collapsible Voice Settings panel ──────────────────────────────── */}
      {showSettings && (
        <div className="mx-auto mt-3 w-full max-w-md px-4 animate-fade-in">
          <div className="rounded-xl border border-border bg-bg-muted p-4 shadow-md space-y-3">
            <div>
              <p className="text-xs font-semibold text-text-primary mb-2">
                Speech recognition
              </p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'browser', label: 'Browser (free)' },
                  { id: 'gemini', label: 'Gemini Voice' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      updateSettings(s => ({ ...s, sttEngine: opt.id }))
                      if (open && statusRef.current === 'listening' && !mutedRef.current) {
                        stopListening()
                        setTimeout(() => startListeningRef.current?.(), 120)
                      }
                    }}
                    className={cn(
                      'px-3 py-2 rounded-lg text-xs font-medium border text-left transition-colors',
                      settings.sttEngine === opt.id
                        ? 'bg-accent-subtle border-accent text-accent'
                        : 'bg-bg border-border text-text-secondary hover:text-text-primary'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <p className="text-xs font-semibold text-text-primary mb-2">
                Assistant voice
              </p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: 'browser', label: 'Browser (free)' },
                  { id: 'gemini', label: 'Gemini voice' },
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => updateSettings(s => ({ ...s, ttsEngine: opt.id }))}
                    className={cn(
                      'px-3 py-2 rounded-lg text-xs font-medium border text-left transition-colors',
                      settings.ttsEngine === opt.id
                        ? 'bg-accent-subtle border-accent text-accent'
                        : 'bg-bg border-border text-text-secondary hover:text-text-primary'
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Fallback notice / Slow wake-up notice / Error with Retry ──────── */}
      {(notice || wakingUp || errorState) && (
        <div className="mx-auto mt-3 px-4 max-w-md w-full space-y-2">
          {wakingUp && (
            <div className="px-3 py-2 rounded-lg bg-accent-subtle border border-accent/30 text-xs text-accent text-center">
              Waking up the server… (first request can take ~30s on free hosting)
            </div>
          )}
          {notice && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-warning/10 border border-warning/30 text-xs text-text-primary">
              <AlertTriangle size={14} className="text-warning shrink-0" />
              <span className="flex-1">{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Dismiss notice"
                className="text-text-tertiary hover:text-text-primary"
              >
                <X size={13} />
              </button>
            </div>
          )}
          {errorState && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-danger/10 border border-danger/30 text-xs text-danger"
            >
              <span className="flex-1">{errorState.message}</span>
              {errorState.canRetry && (
                <Button
                  variant="secondary"
                  size="xs"
                  leftIcon={<RefreshCw size={11} />}
                  onClick={() => {
                    setErrorState(null)
                    startListening()
                  }}
                >
                  Retry
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Center audio-reactive orb + live captions ─────────────────────── */}
      <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
        <button
          type="button"
          onClick={handleOrbClick}
          style={{ transform: `scale(${orbScale.toFixed(3)})` }}
          aria-label={
            status === 'listening'
              ? 'Stop listening and send'
              : status === 'speaking'
              ? 'Interrupt assistant'
              : 'Start listening'
          }
          className={cn(
            'relative w-32 h-32 rounded-full flex items-center justify-center transition-all duration-150',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-4',
            status === 'listening' && 'bg-accent/15 border-2 border-accent shadow-lg shadow-accent/20',
            status === 'thinking' && 'bg-bg-muted border-2 border-accent/50 animate-pulse',
            status === 'speaking' && 'bg-accent border-2 border-accent text-white shadow-xl shadow-accent/30',
            status === 'idle' && 'bg-bg-muted border-2 border-border hover:border-accent/60'
          )}
        >
          {status === 'listening' && !muted && (
            <span className="absolute inset-0 rounded-full border-2 border-accent/40 animate-ping" />
          )}
          {status === 'speaking' ? (
            <Volume2 size={36} />
          ) : status === 'thinking' ? (
            <AudioLines size={36} className="text-accent animate-pulse" />
          ) : muted || status === 'idle' ? (
            <MicOff size={32} className="text-text-tertiary" />
          ) : (
            <Mic size={36} className="text-accent" />
          )}
        </button>

        <p className="mt-6 text-base font-semibold text-text-primary">
          {muted
            ? 'Muted'
            : status === 'listening'
            ? 'Listening…'
            : status === 'thinking'
            ? 'Thinking…'
            : status === 'speaking'
            ? 'Speaking…'
            : 'Ready'}
        </p>

        <p className="mt-1.5 text-xs text-text-tertiary max-w-sm">
          {muted
            ? 'Press Space or tap Unmute to speak.'
            : status === 'listening'
            ? 'Speak naturally — pauses ~1.5s to send automatically.'
            : status === 'speaking'
            ? 'Start speaking anytime or tap the orb to interrupt.'
            : status === 'thinking'
            ? 'Searching your documents & preparing an answer.'
            : 'Tap the orb to start speaking.'}
        </p>

        {showCaptions && transcript && (
          <div className="mt-5 max-w-md px-4 py-2.5 rounded-xl bg-bg-muted border border-border text-xs text-text-primary">
            “{transcript}”
          </div>
        )}

        {showCaptions && status === 'speaking' && assistantPreview && (
          <p className="mt-3 max-w-lg text-xs text-text-secondary line-clamp-3 leading-relaxed">
            {assistantPreview}
          </p>
        )}
      </div>

      {/* ── Bottom controls: Mute + End ───────────────────────────────────── */}
      <div className="pb-8 pt-2 flex items-center justify-center gap-3 shrink-0">
        <Button
          variant="secondary"
          size="md"
          leftIcon={muted ? <MicOff size={15} /> : <Mic size={15} />}
          onClick={toggleMute}
          className="rounded-full px-5"
        >
          {muted ? 'Unmute' : 'Mute'}
        </Button>
        <Button
          variant="danger"
          size="md"
          leftIcon={<PhoneOff size={15} />}
          onClick={onClose}
          className="rounded-full px-6"
        >
          End
        </Button>
      </div>
    </div>
  )
}
