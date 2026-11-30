/**
 * LiveKitVoiceOverlay — Real-time WebRTC Conversation Mode powered by LiveKit Agents.
 *
 * Flow:
 * 1. User taps "Start conversation" -> unlocks audio + requests mic + fetches /api/livekit/token.
 * 2. Connects to LiveKitRoom with echoCancellation & noiseSuppression.
 * 3. RoomAudioRenderer plays the agent's voice; useVoiceAssistant tracks real agent state
 *    (connecting, listening, thinking, speaking) and agent transcriptions.
 * 4. Listens for LiveKit data packets (`knowly.sources`, `knowly.videos`, `knowly.turn`)
 *    and renders expandable source chips + YouTube tutorial cards right in the overlay.
 * 5. On End, cleanly disconnects and refreshes the conversation in ChatPage history.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  LiveKitRoom,
  RoomAudioRenderer,
  useLocalParticipant,
  useRoomContext,
  useVoiceAssistant,
} from '@livekit/components-react'
import { RoomEvent } from 'livekit-client'
import {
  AudioLines,
  Bot,
  Captions,
  CaptionsOff,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Volume2,
  X,
} from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { Button } from '@/components/ui/Button'
import { VideoSection } from '@/components/chat/VideoSection'

const AGENT_JOIN_TIMEOUT_MS = 15000
const SLOW_SERVER_MS = 4000

function mapAgentState(rawState, isConnected) {
  if (!isConnected) return 'connecting'
  if (rawState === 'listening') return 'listening'
  if (rawState === 'thinking') return 'thinking'
  if (rawState === 'speaking') return 'speaking'
  return 'connecting'
}

function OverlaySources({ sources }) {
  const [openIdx, setOpenIdx] = useState(null)
  if (!sources || sources.length === 0) return null
  const active = openIdx !== null ? sources[openIdx] : null

  return (
    <div className="mt-3 pt-2.5 border-t border-border/60 text-left">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-2xs font-medium text-text-tertiary mr-1">Sources:</span>
        {sources.map((src, idx) => {
          const isOpen = openIdx === idx
          return (
            <button
              key={`${src.chunk_id ?? idx}-${src.number}`}
              type="button"
              onClick={() => setOpenIdx(isOpen ? null : idx)}
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-2xs font-medium border transition-colors',
                isOpen
                  ? 'bg-accent-subtle text-accent border-accent/40'
                  : 'bg-bg-muted text-text-secondary border-border hover:text-text-primary'
              )}
            >
              <FileText size={11} className="shrink-0" />
              <span>[{src.number}] {src.title}</span>
              {isOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>
          )
        })}
      </div>
      {active && (
        <div className="mt-2 p-2.5 rounded-lg bg-bg-muted border border-border text-xs text-text-secondary max-h-28 overflow-y-auto">
          {active.content}
        </div>
      )}
    </div>
  )
}

function RoomSessionView({
  onEnd,
  onRetry,
  onConversationId,
}) {
  const room = useRoomContext()
  const { localParticipant, isMicrophoneEnabled } = useLocalParticipant()
  const { state: rawAgentState, agentTranscriptions, agent } = useVoiceAssistant()

  const [isConnected, setIsConnected] = useState(room.state === 'connected')
  const [showCaptions, setShowCaptions] = useState(true)
  const [userCaption, setUserCaption] = useState('')
  const [agentCaption, setAgentCaption] = useState('')
  const [sources, setSources] = useState([])
  const [videos, setVideos] = useState([])
  const [agentTimeout, setAgentTimeout] = useState(false)
  const [connError, setConnError] = useState(null)

  const reconnectTriedRef = useRef(false)
  const uiState = mapAgentState(rawAgentState, isConnected)

  // Latest agent transcription from useVoiceAssistant
  useEffect(() => {
    if (agentTranscriptions && agentTranscriptions.length > 0) {
      const latest = agentTranscriptions[agentTranscriptions.length - 1]
      if (latest?.text) setAgentCaption(latest.text)
    }
  }, [agentTranscriptions])

  // Track room connection, user transcriptions, and structured data packets
  useEffect(() => {
    const onConnected = () => {
      console.info('[LiveKit] room joined:', room.name)
      setIsConnected(true)
      setConnError(null)
    }

    const onDisconnected = () => {
      setIsConnected(false)
    }

    const onReconnecting = () => {
      if (!reconnectTriedRef.current) {
        reconnectTriedRef.current = true
        setConnError('Connection interrupted — reconnecting…')
      }
    }

    const onReconnected = () => {
      setConnError(null)
      setIsConnected(true)
    }

    const onTranscription = (segments, participant) => {
      const text = segments.map(s => s.text).join(' ').trim()
      if (!text) return
      if (participant?.identity === localParticipant?.identity) {
        console.info('[LiveKit] user speech:', text)
        setUserCaption(text)
      } else {
        setAgentCaption(text)
      }
    }

    const onData = (payload, _participant, _kind, topic) => {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(payload))
        if (topic === 'knowly.sources') {
          setSources(parsed.sources ?? [])
        } else if (topic === 'knowly.videos') {
          setVideos(parsed.videos ?? [])
        } else if (topic === 'knowly.turn') {
          if (parsed.content) setAgentCaption(parsed.content)
          if (parsed.sources) setSources(parsed.sources)
          if (parsed.videos) setVideos(parsed.videos)
          if (parsed.conversation_id) onConversationId?.(parsed.conversation_id)
        }
      } catch {
        // ignore malformed data packets
      }
    }

    room.on(RoomEvent.Connected, onConnected)
    room.on(RoomEvent.Disconnected, onDisconnected)
    room.on(RoomEvent.Reconnecting, onReconnecting)
    room.on(RoomEvent.Reconnected, onReconnected)
    room.on(RoomEvent.TranscriptionReceived, onTranscription)
    room.on(RoomEvent.DataReceived, onData)

    return () => {
      room.off(RoomEvent.Connected, onConnected)
      room.off(RoomEvent.Disconnected, onDisconnected)
      room.off(RoomEvent.Reconnecting, onReconnecting)
      room.off(RoomEvent.Reconnected, onReconnected)
      room.off(RoomEvent.TranscriptionReceived, onTranscription)
      room.off(RoomEvent.DataReceived, onData)
    }
  }, [room, localParticipant, onConversationId])

  // Friendly message if the agent does not join within 15 seconds
  useEffect(() => {
    if (agent) {
      console.info('[LiveKit] agent joined:', agent.identity)
      setAgentTimeout(false)
      return
    }
    const timer = setTimeout(() => {
      if (!agent) {
        setAgentTimeout(true)
      }
    }, AGENT_JOIN_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [agent])

  const toggleMute = useCallback(async () => {
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled)
    } catch {
      // ignore
    }
  }, [localParticipant, isMicrophoneEnabled])

  // Keyboard shortcuts: Space = mute/unmute, Esc = End
  useEffect(() => {
    const onKeyDown = e => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onEnd()
      } else if (e.code === 'Space' && !['INPUT', 'TEXTAREA', 'BUTTON'].includes(e.target?.tagName)) {
        e.preventDefault()
        toggleMute()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onEnd, toggleMute])

  return (
    <div className="flex flex-col h-full w-full">
      <RoomAudioRenderer />

      {/* Top bar */}
      <div className="flex items-center justify-between px-4 sm:px-6 h-14 border-b border-border/60 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-accent-subtle flex items-center justify-center shrink-0">
            <Bot size={15} className="text-accent" aria-hidden="true" />
          </div>
          <span className="text-sm font-semibold text-text-primary">Conversation</span>
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-2xs font-medium bg-bg-muted border border-border text-text-secondary">
            LiveKit Voice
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
          <Button variant="ghost" size="sm" iconOnly onClick={onEnd} aria-label="Close">
            <X size={16} />
          </Button>
        </div>
      </div>

      {/* Connection / timeout alerts */}
      {(agentTimeout || connError) && (
        <div className="mx-auto mt-3 px-4 max-w-md w-full space-y-2">
          {connError && (
            <div className="px-3 py-2 rounded-lg bg-warning/10 border border-warning/30 text-xs text-text-primary text-center">
              {connError}
            </div>
          )}
          {agentTimeout && (
            <div
              role="alert"
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-danger/10 border border-danger/30 text-xs text-danger"
            >
              <span>Agent did not join within 15 seconds. Ensure the agent worker is running.</span>
              <Button variant="secondary" size="xs" leftIcon={<RefreshCw size={11} />} onClick={onRetry}>
                Retry
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Center orb + captions + sources/videos */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 flex flex-col items-center justify-center">
        <div className="w-full max-w-lg flex flex-col items-center text-center">
          <div
            className={cn(
              'relative w-32 h-32 rounded-full flex items-center justify-center transition-all duration-200',
              uiState === 'connecting' && 'bg-bg-muted border-2 border-border',
              uiState === 'listening' && 'bg-accent/15 border-2 border-accent shadow-lg shadow-accent/20',
              uiState === 'thinking' && 'bg-bg-muted border-2 border-accent/50 animate-pulse',
              uiState === 'speaking' && 'bg-accent border-2 border-accent text-white shadow-xl shadow-accent/30 scale-105'
            )}
          >
            {uiState === 'listening' && isMicrophoneEnabled && (
              <span className="absolute inset-0 rounded-full border-2 border-accent/40 animate-ping" />
            )}
            {uiState === 'connecting' ? (
              <Loader2 size={32} className="text-accent animate-spin" />
            ) : uiState === 'speaking' ? (
              <Volume2 size={36} />
            ) : uiState === 'thinking' ? (
              <AudioLines size={36} className="text-accent animate-pulse" />
            ) : !isMicrophoneEnabled ? (
              <MicOff size={32} className="text-text-tertiary" />
            ) : (
              <Mic size={36} className="text-accent" />
            )}
          </div>

          <p className="mt-5 text-base font-semibold text-text-primary">
            {!isMicrophoneEnabled && uiState === 'listening'
              ? 'Muted'
              : uiState === 'connecting'
              ? 'Connecting…'
              : uiState === 'listening'
              ? 'Listening…'
              : uiState === 'thinking'
              ? 'Thinking…'
              : 'Speaking…'}
          </p>

          <p className="mt-1 text-xs text-text-tertiary">
            {uiState === 'speaking'
              ? 'Speak anytime to interrupt.'
              : uiState === 'listening'
              ? 'Speak naturally — LiveKit detects your turn automatically.'
              : 'Real-time voice via LiveKit'}
          </p>

          {showCaptions && userCaption && (
            <div className="mt-4 px-4 py-2 rounded-xl bg-bg-muted border border-border text-xs text-text-primary">
              “{userCaption}”
            </div>
          )}

          {showCaptions && agentCaption && (
            <p className="mt-3 text-xs text-text-secondary leading-relaxed max-w-md">
              {agentCaption}
            </p>
          )}

          <div className="w-full mt-4">
            <OverlaySources sources={sources} />
            {videos.length > 0 && <VideoSection videos={videos} loading={false} />}
          </div>
        </div>
      </div>

      {/* Bottom controls */}
      <div className="pb-8 pt-2 flex items-center justify-center gap-3 shrink-0">
        <Button
          variant="secondary"
          size="md"
          leftIcon={!isMicrophoneEnabled ? <MicOff size={15} /> : <Mic size={15} />}
          onClick={toggleMute}
          className="rounded-full px-5"
        >
          {!isMicrophoneEnabled ? 'Unmute' : 'Mute'}
        </Button>
        <Button
          variant="danger"
          size="md"
          leftIcon={<PhoneOff size={15} />}
          onClick={onEnd}
          className="rounded-full px-6"
        >
          End
        </Button>
      </div>
    </div>
  )
}

export function LiveKitVoiceOverlay({
  open,
  conversationId,
  onClose,
  onConversationReady,
}) {
  const [tokenData, setTokenData] = useState(null)
  const [errorMsg, setErrorMsg] = useState(null)
  const [wakingUp, setWakingUp] = useState(false)
  const [attemptKey, setAttemptKey] = useState(0)

  const handleEnd = useCallback(() => {
    setTokenData(null)
    setErrorMsg(null)
    onClose(tokenData?.conversation_id ?? conversationId)
  }, [conversationId, onClose, tokenData])

  useEffect(() => {
    if (!open) {
      setTokenData(null)
      setErrorMsg(null)
      setWakingUp(false)
      return
    }

    let cancelled = false
    const slowTimer = setTimeout(() => {
      if (!cancelled) setWakingUp(true)
    }, SLOW_SERVER_MS)

    async function initSession() {
      setErrorMsg(null)
      // Check microphone availability & permission first
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMsg('Microphone is not supported in this browser.')
        clearTimeout(slowTimer)
        return
      }
      try {
        const probe = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
        probe.getTracks().forEach(t => t.stop())
      } catch (err) {
        clearTimeout(slowTimer)
        const name = err?.name || ''
        setErrorMsg(
          name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? 'No microphone found. Please connect a microphone and retry.'
            : 'Microphone permission denied. Allow mic access in browser settings and retry.'
        )
        return
      }

      try {
        const data = await api.getLiveKitToken(conversationId)
        clearTimeout(slowTimer)
        if (cancelled) return
        setWakingUp(false)
        setTokenData(data)
        if (data?.conversation_id) {
          onConversationReady?.(data.conversation_id)
        }
      } catch (err) {
        clearTimeout(slowTimer)
        if (cancelled) return
        setWakingUp(false)
        setErrorMsg(err.message || 'Could not start voice session.')
      }
    }

    initSession()
    return () => {
      cancelled = true
      clearTimeout(slowTimer)
    }
  }, [open, conversationId, attemptKey, onConversationReady])

  if (!open) return null

  const serverUrl = tokenData?.url || import.meta.env.VITE_LIVEKIT_URL

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Knowly LiveKit Conversation"
      className="fixed inset-0 z-50 flex flex-col bg-bg/95 backdrop-blur-md animate-fade-in"
    >
      {tokenData && serverUrl ? (
        <LiveKitRoom
          key={`${tokenData.room_name}-${attemptKey}`}
          token={tokenData.token}
          serverUrl={serverUrl}
          connect={true}
          audio={{ echoCancellation: true, noiseSuppression: true, autoGainControl: true }}
          video={false}
          onError={err => setErrorMsg(err?.message || 'LiveKit connection error.')}
        >
          <RoomSessionView
            onEnd={handleEnd}
            onRetry={() => setAttemptKey(k => k + 1)}
            onConversationId={onConversationReady}
          />
        </LiveKitRoom>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center px-6 text-center">
          <div className="w-24 h-24 rounded-full bg-bg-muted border-2 border-border flex items-center justify-center mb-5">
            {errorMsg ? (
              <MicOff size={28} className="text-danger" />
            ) : (
              <Loader2 size={28} className="text-accent animate-spin" />
            )}
          </div>

          <p className="text-base font-semibold text-text-primary">
            {errorMsg ? 'Unable to start conversation' : 'Connecting to Knowly…'}
          </p>

          {wakingUp && !errorMsg && (
            <p className="mt-2 text-xs text-accent max-w-sm">
              Waking up the server… (Render free plan can take ~30 seconds)
            </p>
          )}

          {errorMsg && (
            <p className="mt-2 text-xs text-danger max-w-sm">{errorMsg}</p>
          )}

          <div className="mt-6 flex items-center gap-3">
            {errorMsg && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<RefreshCw size={13} />}
                onClick={() => setAttemptKey(k => k + 1)}
              >
                Retry
              </Button>
            )}
            <Button variant="danger" size="sm" onClick={handleEnd}>
              End
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
