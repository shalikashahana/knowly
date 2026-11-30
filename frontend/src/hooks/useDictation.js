/**
 * useDictation — Reusable browser-only SpeechRecognition hook for input-box dictation.
 *
 * Uses ONLY window.SpeechRecognition / window.webkitSpeechRecognition (zero backend calls).
 * Features:
 *   - continuous = true, interimResults = true
 *   - Preserves existing typed text and appends final + interim results cleanly
 *   - Auto-restarts after ~250ms on Chrome silence/timeout without overlapping or duplicating
 *   - Friendly error messages for blocked mic, missing mic, and network errors
 *   - Ref-based state to avoid stale closures and clean teardown on unmount
 */

import { useCallback, useEffect, useRef, useState } from 'react'

export const DEFAULT_DICTATION_LANG = 'en-US'

function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}

function joinParts(...parts) {
  return parts
    .map(p => (p || '').trim())
    .filter(Boolean)
    .join(' ')
}

export function useDictation({
  lang = DEFAULT_DICTATION_LANG,
  onTranscript,
  onError,
} = {}) {
  const supported = Boolean(getSpeechRecognitionCtor())

  const [isListening, setIsListening] = useState(false)
  const [isBlocked, setIsBlocked] = useState(false)

  const activeRef = useRef(false)
  const recognitionRef = useRef(null)
  const restartTimerRef = useRef(null)

  // Text buffers: baseText = text before current recognition run; finalText = finalized segments in current run
  const baseTextRef = useRef('')
  const finalTextRef = useRef('')

  // Keep latest callbacks in refs so event handlers never go stale
  const onTranscriptRef = useRef(onTranscript)
  const onErrorRef = useRef(onError)
  onTranscriptRef.current = onTranscript
  onErrorRef.current = onError

  const clearRestartTimer = () => {
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current)
      restartTimerRef.current = null
    }
  }

  const teardownRecognition = () => {
    const rec = recognitionRef.current
    if (!rec) return
    recognitionRef.current = null
    rec.onresult = null
    rec.onerror = null
    rec.onend = null
    try {
      rec.stop()
    } catch {
      // ignore if already stopped
    }
  }

  const stop = useCallback(() => {
    activeRef.current = false
    clearRestartTimer()
    teardownRecognition()
    // Fold any finalized text into baseText and clear session buffer
    baseTextRef.current = joinParts(baseTextRef.current, finalTextRef.current)
    finalTextRef.current = ''
    setIsListening(false)
  }, [])

  const launchInstance = useCallback(() => {
    if (!activeRef.current) return
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) return

    // Never allow overlapping recognition instances
    teardownRecognition()

    const recognition = new Ctor()
    recognition.lang = lang
    recognition.continuous = true
    recognition.interimResults = true
    recognition.maxAlternatives = 1
    recognitionRef.current = recognition

    recognition.onresult = event => {
      if (!activeRef.current) return
      let interim = ''

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i]
        const text = (res[0]?.transcript || '').trim()
        if (!text) continue
        if (res.isFinal) {
          finalTextRef.current = joinParts(finalTextRef.current, text)
        } else {
          interim = joinParts(interim, text)
        }
      }

      const combined = joinParts(baseTextRef.current, finalTextRef.current, interim)
      onTranscriptRef.current?.(combined)
    }

    recognition.onerror = event => {
      const code = event?.error
      if (code === 'no-speech' || code === 'aborted') {
        // Quietly allow onend to restart without showing an error
        return
      }

      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setIsBlocked(true)
        stop()
        onErrorRef.current?.(
          'Microphone is blocked. Click the lock icon in the address bar and allow the microphone.'
        )
        return
      }

      if (code === 'audio-capture') {
        stop()
        onErrorRef.current?.('No microphone found.')
        return
      }

      if (code === 'network') {
        stop()
        onErrorRef.current?.('Speech recognition needs an internet connection.')
        return
      }

      stop()
      onErrorRef.current?.('Could not start dictation. Please try again.')
    }

    recognition.onend = () => {
      recognitionRef.current = null
      if (!activeRef.current) {
        setIsListening(false)
        return
      }

      // Fold finalized text from this run into baseText so restart never duplicates it
      baseTextRef.current = joinParts(baseTextRef.current, finalTextRef.current)
      finalTextRef.current = ''

      clearRestartTimer()
      restartTimerRef.current = setTimeout(() => {
        if (activeRef.current) {
          launchInstance()
        }
      }, 250)
    }

    try {
      recognition.start()
    } catch {
      stop()
      onErrorRef.current?.('Could not start dictation. Please try again.')
    }
  }, [lang, stop])

  const start = useCallback(
    (initialText = '') => {
      if (!supported || isBlocked) return
      if (activeRef.current) return

      baseTextRef.current = (initialText || '').trim()
      finalTextRef.current = ''
      activeRef.current = true
      setIsListening(true)
      launchInstance()
    },
    [supported, isBlocked, launchInstance]
  )

  const toggle = useCallback(
    (currentText = '') => {
      if (activeRef.current) {
        stop()
      } else {
        start(currentText)
      }
    },
    [start, stop]
  )

  // Clean up on unmount so mic light never stays stuck
  useEffect(() => {
    return () => {
      activeRef.current = false
      clearRestartTimer()
      teardownRecognition()
    }
  }, [])

  return {
    supported,
    isListening,
    isBlocked,
    start,
    stop,
    toggle,
  }
}
