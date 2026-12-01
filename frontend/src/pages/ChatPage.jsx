import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  AudioLines,
  Bot,
  ChevronDown,
  ChevronUp,
  FileText,
  Mic,
  MicOff,
  RotateCcw,
  Sparkles,
  Square,
} from 'lucide-react'
import { api } from '@/lib/api'
import { cn } from '@/lib/cn'
import { useAuth } from '@/contexts/AuthContext'
import { useConversations } from '@/contexts/ConversationsContext'
import { usePageTitle } from '@/hooks/usePageTitle'
import { useDictation } from '@/hooks/useDictation'
import { useToast } from '@/components/ui/Toast'
import { MarkdownMessage } from '@/components/chat/MarkdownMessage'
import { VideoSection } from '@/components/chat/VideoSection'
import { VoiceOverlay } from '@/components/chat/VoiceOverlay'
import { LiveKitVoiceOverlay } from '@/components/chat/LiveKitVoiceOverlay'
import { unlockAudioPlayback } from '@/lib/voiceText'

const VOICE_ENGINE = (import.meta.env.VITE_VOICE_ENGINE ?? 'livekit').toLowerCase()
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'

const SUGGESTIONS = [
  'Summarize my uploaded documents',
  'What are the key takeaways in my notes?',
  'Explain vector embeddings simply',
  'Give me a Python FastAPI starter example',
]

/* ── Typing indicator ─────────────────────────────────────────────────────── */
function TypingIndicator() {
  return (
    <div className="flex items-center gap-1.5 py-2" aria-label="Knowly is thinking">
      <span className="w-1.5 h-1.5 rounded-full bg-text-tertiary animate-bounce [animation-delay:-0.3s]" />
      <span className="w-1.5 h-1.5 rounded-full bg-text-tertiary animate-bounce [animation-delay:-0.15s]" />
      <span className="w-1.5 h-1.5 rounded-full bg-text-tertiary animate-bounce" />
    </div>
  )
}

/* ── Expandable source chips ──────────────────────────────────────────────── */
function SourceChips({ sources }) {
  const [expandedIdx, setExpandedIdx] = useState(null)

  if (!sources || sources.length === 0) return null

  const activeSource = expandedIdx !== null ? sources[expandedIdx] : null

  return (
    <div className="mt-3 pt-2.5 border-t border-border/60">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-2xs font-medium text-text-tertiary mr-1">Sources:</span>
        {sources.map((src, idx) => {
          const isOpen = expandedIdx === idx
          return (
            <button
              key={`${src.chunk_id ?? idx}-${src.number}`}
              type="button"
              onClick={() => setExpandedIdx(isOpen ? null : idx)}
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-2xs font-medium border',
                'transition-all duration-150',
                isOpen
                  ? 'bg-accent-subtle text-accent border-accent/40'
                  : 'bg-bg-muted text-text-secondary border-border hover:border-border-strong hover:text-text-primary'
              )}
            >
              <FileText size={11} className="shrink-0" aria-hidden="true" />
              <span>[{src.number}] {src.title}</span>
              {isOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>
          )
        })}
      </div>

      {activeSource && (
        <div className="mt-2.5 p-3 rounded-lg bg-bg-muted border border-border text-xs text-text-secondary animate-fade-in">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="font-medium text-text-primary">
              [{activeSource.number}] {activeSource.title}
            </span>
            {typeof activeSource.similarity === 'number' && (
              <span className="text-2xs text-text-tertiary font-mono">
                {Math.round(activeSource.similarity * 100)}% match
              </span>
            )}
          </div>
          <p className="whitespace-pre-wrap leading-relaxed text-text-secondary">
            {activeSource.content}
          </p>
        </div>
      )}
    </div>
  )
}

/* ── Main ChatPage ────────────────────────────────────────────────────────── */
export default function ChatPage() {
  const { id: routeConvId } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { upsertConversation, refreshConversations, conversations } = useConversations()
  const { toast } = useToast()

  // Set page title to the active conversation name when browsing history
  const activeConv = conversations?.find(c => c.id === routeConvId)
  usePageTitle(activeConv?.title ?? 'Chat')

  const [messages, setMessages] = useState([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [input, setInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [errorMsg, setErrorMsg] = useState(null)
  const [lastPrompt, setLastPrompt] = useState('')
  const [showScrollBtn, setShowScrollBtn] = useState(false)
  const [voiceOpen, setVoiceOpen] = useState(false)
  const [readyDocs, setReadyDocs] = useState([])

  const {
    supported: dictationSupported,
    isListening: isDictating,
    isBlocked: dictationBlocked,
    stop: stopDictation,
    toggle: toggleDictation,
  } = useDictation({
    onTranscript: text => setInput(text),
    onError: msg =>
      toast({
        title: 'Dictation',
        description: msg,
        variant: 'error',
      }),
  })

  const scrollContainerRef = useRef(null)
  const bottomRef = useRef(null)
  const textareaRef = useRef(null)
  const abortRef = useRef(null)
  const userScrolledUpRef = useRef(false)
  // Prevents reloading history from DB right when a new conversation URL is pushed mid-stream
  const skipNextFetchRef = useRef(false)
  const sendMessageRef = useRef(null)

  const firstName =
    user?.displayName?.split(' ')[0] ||
    user?.email?.split('@')[0] ||
    'there'

  /* ── Load conversation messages when route :id changes ───────────────────── */
  useEffect(() => {
    if (!routeConvId) {
      setMessages([])
      setErrorMsg(null)
      return
    }
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false
      return
    }

    let cancelled = false
    setLoadingHistory(true)
    setErrorMsg(null)

    api
      .get(`/api/conversations/${routeConvId}/messages`)
      .then(data => {
        if (!cancelled) {
          setMessages(data.messages ?? [])
          userScrolledUpRef.current = false
        }
      })
      .catch(err => {
        if (!cancelled) {
          setErrorMsg(err.message || 'Could not load conversation.')
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHistory(false)
      })

    return () => {
      cancelled = true
    }
  }, [routeConvId])

  /* ── Smart auto-scroll ───────────────────────────────────────────────────── */
  const scrollToBottom = useCallback((behavior = 'smooth') => {
    bottomRef.current?.scrollIntoView({ behavior })
  }, [])

  useEffect(() => {
    if (!userScrolledUpRef.current) {
      scrollToBottom(isStreaming ? 'auto' : 'smooth')
    }
  }, [messages, isStreaming, scrollToBottom])

  const handleScroll = () => {
    const el = scrollContainerRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    const scrolledUp = distanceFromBottom > 80
    userScrolledUpRef.current = scrolledUp
    setShowScrollBtn(scrolledUp)
  }

  /* ── Auto-growing textarea ───────────────────────────────────────────────── */
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [input])

  /* ── Send & stream message ───────────────────────────────────────────────── */
  const sendMessage = async (textOverride, { voiceMode = false } = {}) => {
    const text = (textOverride ?? input).trim()
    if (!text || isStreaming) return ''

    // Stop dictation cleanly when sending a message
    if (isDictating) stopDictation()

    setErrorMsg(null)
    setLastPrompt(text)
    if (!textOverride) setInput('')
    userScrolledUpRef.current = false
    setShowScrollBtn(false)

    const tempUserId = `u-${Date.now()}`
    const tempAiId = `a-${Date.now()}`

    setMessages(prev => [
      ...prev,
      { id: tempUserId, role: 'user', content: text },
      // videosLoading tracks whether YT fetch is in-flight; videos stores the results
      { id: tempAiId, role: 'assistant', content: '', sources: [], videos: [], videosLoading: false, streaming: true },
    ])
    setIsStreaming(true)

    const controller = new AbortController()
    abortRef.current = controller
    let timedOut = false
    const streamTimeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 65000)

    let activeConvId = routeConvId ?? null
    let streamedReply = ''

    try {
      await api.streamChat({
        conversationId: activeConvId,
        message: text,
        voiceMode,
        signal: controller.signal,
        onMeta: meta => {
          if (meta?.conversation_id) {
            activeConvId = meta.conversation_id
            upsertConversation({
              id: meta.conversation_id,
              title: meta.title || text.slice(0, 48),
              updated_at: new Date().toISOString(),
            })
            if (!routeConvId) {
              skipNextFetchRef.current = true
              navigate(`/chat/${meta.conversation_id}`, { replace: true })
            }
          }
        },
        onToken: token => {
          streamedReply += token
          setMessages(prev =>
            prev.map(m =>
              m.id === tempAiId ? { ...m, content: m.content + token } : m
            )
          )
        },
        // videos_loading fires before the YouTube fetch starts — show skeleton
        onVideosLoading: loading => {
          setMessages(prev =>
            prev.map(m =>
              m.id === tempAiId ? { ...m, videosLoading: loading } : m
            )
          )
        },
        // videos fires when YouTube results arrive — replace skeleton with cards
        onVideos: videos => {
          setMessages(prev =>
            prev.map(m =>
              m.id === tempAiId ? { ...m, videos, videosLoading: false } : m
            )
          )
        },
        onDone: done => {
          setMessages(prev =>
            prev.map(m =>
              m.id === tempAiId
                ? { ...m, sources: done?.sources ?? [], streaming: false }
                : m
            )
          )
        },
        onError: msg => {
          setErrorMsg(msg || 'An error occurred while generating the response.')
          setMessages(prev =>
            prev.filter(m => !(m.id === tempAiId && !m.content))
          )
        },
      })
    } catch (err) {
      if (err.name === 'AbortError') {
        if (timedOut) {
          setErrorMsg('Response timed out. Please try again.')
        }
        setMessages(prev =>
          prev
            .filter(m => !(m.id === tempAiId && !m.content))
            .map(m => (m.id === tempAiId ? { ...m, streaming: false } : m))
        )
      } else {
        setErrorMsg(err.message || 'Network error. Please check your connection and try again.')
        // Remove empty assistant placeholder if nothing streamed yet
        setMessages(prev =>
          prev.filter(m => !(m.id === tempAiId && !m.content))
        )
      }
    } finally {
      clearTimeout(streamTimeoutId)
      setIsStreaming(false)
      abortRef.current = null
      setMessages(prev =>
        prev.map(m => (m.id === tempAiId ? { ...m, streaming: false } : m))
      )
    }
    return streamedReply.trim()
  }
  sendMessageRef.current = sendMessage

  useEffect(() => {
    const incomingPrompt = location.state?.prompt
    if (incomingPrompt && typeof incomingPrompt === 'string') {
      navigate(location.pathname, { replace: true, state: null })
      sendMessageRef.current?.(incomingPrompt)
    }
  }, [location.state, location.pathname, navigate])

  const handleStop = () => {
    abortRef.current?.abort()
  }

  const handleRetry = () => {
    if (!lastPrompt || isStreaming) return
    // Remove the last user message if we're retrying a failed turn
    setMessages(prev => {
      const copy = [...prev]
      if (copy.length > 0 && copy[copy.length - 1].role === 'user') {
        copy.pop()
      }
      return copy
    })
    sendMessage(lastPrompt)
  }

  const handleKeyDown = e => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  /* ── Stop dictation on route change or when conversation overlay opens ───── */
  useEffect(() => {
    stopDictation()
  }, [routeConvId, stopDictation])

  useEffect(() => {
    if (voiceOpen) stopDictation()
  }, [voiceOpen, stopDictation])

  const suggestions = useMemo(() => {
    const latestReady = readyDocs[0]
    if (!latestReady) return SUGGESTIONS
    const docName = latestReady.title || latestReady.file_name
    return [
      `Summarize "${docName}" using its key points`,
      ...SUGGESTIONS.slice(1),
    ]
  }, [readyDocs])

  useEffect(() => {
    if (routeConvId) return
    let cancelled = false
    api
      .get('/api/documents')
      .then(data => {
        if (!cancelled) {
          setReadyDocs((data.documents ?? []).filter(d => d.status === 'ready'))
        }
      })
      .catch(() => {
        // Non-blocking: keep default suggestions if documents can't be fetched
      })
    return () => {
      cancelled = true
    }
  }, [routeConvId])

  const showEmptyState = !loadingHistory && messages.length === 0

  return (
    <div className="flex flex-col h-full w-full relative bg-bg">
      {/* ── Scrollable messages area ──────────────────────────────────────── */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 sm:px-6"
      >
        <div className="max-w-[760px] mx-auto w-full h-full flex flex-col">
          {/* Loading skeleton */}
          {loadingHistory && (
            <div className="py-8 space-y-6">
              <Skeleton.Card rows={2} />
              <Skeleton.Card rows={3} />
            </div>
          )}

          {/* Empty state */}
          {showEmptyState && (
            <div className="flex flex-col items-center justify-center flex-1 py-16 animate-fade-in">
              <div className="w-12 h-12 rounded-2xl bg-accent-subtle border border-accent/20 flex items-center justify-center mb-5 shadow-xs">
                <Bot size={22} className="text-accent" aria-hidden="true" />
              </div>
              <h1 className="text-2xl font-semibold tracking-tight text-text-primary text-center mb-2">
                Hello, {firstName}
              </h1>
              <p className="text-sm text-text-secondary text-center max-w-md mb-7 leading-relaxed">
                Ask a question, speak in Conversation Mode, or upload documents for source-cited answers.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-lg">
                {suggestions.map(suggestion => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => sendMessage(suggestion)}
                    className={cn(
                      'group flex items-center gap-2.5 px-3.5 py-3 rounded-xl text-left',
                      'border border-border bg-bg-muted/70 text-xs text-text-secondary',
                      'hover:-translate-y-0.5 hover:border-accent/50 hover:text-text-primary hover:bg-accent-subtle/60 hover:shadow-sm',
                      'active:translate-y-0 transition-all duration-150'
                    )}
                  >
                    <Sparkles size={13} className="text-accent shrink-0 transition-transform duration-150 group-hover:scale-110" aria-hidden="true" />
                    <span className="truncate">{suggestion}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Messages */}
          {!loadingHistory && messages.length > 0 && (
            <div className="py-6 space-y-6">
              {messages.map(msg => {
                if (msg.role === 'user') {
                  return (
                    <div key={msg.id} className="flex justify-end animate-fade-in">
                      <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl bg-bg-muted border border-border px-4 py-2.5 text-sm text-text-primary whitespace-pre-wrap leading-relaxed">
                        {msg.content}
                      </div>
                    </div>
                  )
                }

                return (
                  <div key={msg.id} className="flex items-start gap-3.5 animate-fade-in">
                    <div className="w-7 h-7 rounded-lg bg-accent-subtle border border-accent/20 flex items-center justify-center shrink-0 mt-0.5">
                      <Bot size={15} className="text-accent" aria-hidden="true" />
                    </div>
                    <div className="flex-1 min-w-0">
                      {msg.streaming && !msg.content ? (
                        <TypingIndicator />
                      ) : (
                        <MarkdownMessage content={msg.content} />
                      )}
                      {!msg.streaming && <SourceChips sources={msg.sources} />}
                      {/* Show skeleton while YT fetch is in-flight during streaming */}
                      {msg.streaming && msg.videosLoading && (
                        <VideoSection videos={[]} loading={true} />
                      )}
                      {/* Show video cards once results arrive (or for old conversations from DB) */}
                      {!msg.streaming && (msg.videos?.length > 0 || false) && (
                        <VideoSection videos={msg.videos} loading={false} />
                      )}
                    </div>
                  </div>
                )
              })}

              {/* Error banner with Retry */}
              {errorMsg && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-danger/10 border border-danger/25 text-xs text-danger animate-fade-in"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertCircle size={15} className="shrink-0" />
                    <span className="truncate">{errorMsg}</span>
                  </div>
                  {lastPrompt && (
                    <Button
                      variant="secondary"
                      size="xs"
                      leftIcon={<RotateCcw size={12} />}
                      onClick={handleRetry}
                      className="shrink-0"
                    >
                      Retry
                    </Button>
                  )}
                </div>
              )}

              <div ref={bottomRef} className="h-2" />
            </div>
          )}
        </div>
      </div>

      {/* Jump to bottom button */}
      {showScrollBtn && (
        <div className="absolute bottom-28 left-1/2 -translate-x-1/2 z-10">
          <button
            type="button"
            onClick={() => {
              userScrolledUpRef.current = false
              setShowScrollBtn(false)
              scrollToBottom('smooth')
            }}
            aria-label="Scroll to bottom"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-bg-muted border border-border shadow-md text-xs text-text-secondary hover:text-text-primary transition-colors"
          >
            <ArrowDown size={13} />
            <span>Jump to bottom</span>
          </button>
        </div>
      )}

      {/* ── Composer ──────────────────────────────────────────────────────── */}
      <div className="px-4 sm:px-6 pb-4 pt-2 bg-bg">
        <div className="max-w-[760px] mx-auto w-full">
          {/* Stop generating pill */}
          {isStreaming && (
            <div className="flex justify-center mb-2">
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<Square size={11} className="fill-current" />}
                onClick={handleStop}
              >
                Stop generating
              </Button>
            </div>
          )}

          <div
            className={cn(
              'flex items-end gap-2 rounded-2xl border bg-bg-muted px-3.5 py-2.5 shadow-xs',
              'transition-all duration-150 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20',
              'border-border'
            )}
          >
            <textarea
              ref={textareaRef}
              rows={1}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={isStreaming}
              placeholder="Message Knowly…"
              aria-label="Message Knowly"
              className="flex-1 resize-none bg-transparent text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none max-h-[180px] py-1 disabled:opacity-60"
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              disabled={isStreaming || voiceOpen || !dictationSupported || dictationBlocked}
              onClick={() => toggleDictation(input)}
              aria-label={
                !dictationSupported
                  ? 'Dictation works in Chrome or Edge.'
                  : dictationBlocked
                  ? 'Microphone is blocked. Click the lock icon in the address bar and allow the microphone.'
                  : isDictating
                  ? 'Stop dictation'
                  : 'Dictate message'
              }
              title={
                !dictationSupported
                  ? 'Dictation works in Chrome or Edge.'
                  : dictationBlocked
                  ? 'Microphone is blocked. Click the lock icon in the address bar and allow the microphone.'
                  : isDictating
                  ? 'Stop dictation'
                  : 'Dictate message'
              }
              className={cn(
                'relative rounded-xl shrink-0',
                isDictating
                  ? 'text-danger bg-danger/10 ring-2 ring-danger/40'
                  : 'text-text-secondary hover:text-accent'
              )}
            >
              {!dictationSupported || dictationBlocked ? (
                <MicOff size={16} />
              ) : (
                <>
                  <Mic size={16} />
                  {isDictating && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1 right-1 w-2 h-2 rounded-full bg-danger animate-ping"
                    />
                  )}
                </>
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              iconOnly
              disabled={isStreaming}
              onClick={() => {
                stopDictation()
                // Unlock audio autoplay on the direct user click gesture
                unlockAudioPlayback()
                setVoiceOpen(true)
              }}
              aria-label="Start conversation"
              title="Start conversation"
              className="rounded-xl shrink-0 text-text-secondary hover:text-accent"
            >
              <AudioLines size={16} />
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              iconOnly
              disabled={isStreaming || !input.trim()}
              onClick={() => sendMessage()}
              aria-label="Send message"
              className="rounded-xl shrink-0"
            >
              <ArrowUp size={16} />
            </Button>
          </div>
          <p className="text-center text-2xs text-text-tertiary mt-2">
            Enter to send · Shift+Enter for new line · Knowly can make mistakes, check sources.
          </p>
        </div>
      </div>

      {/* Conversation Mode overlay (LiveKit by default, or legacy via VITE_VOICE_ENGINE=legacy) */}
      {VOICE_ENGINE === 'legacy' ? (
        <VoiceOverlay
          open={voiceOpen}
          onClose={() => setVoiceOpen(false)}
          onSendVoiceMessage={text => sendMessage(text, { voiceMode: true })}
        />
      ) : (
        <LiveKitVoiceOverlay
          open={voiceOpen}
          conversationId={routeConvId ?? null}
          onConversationReady={convId => {
            if (convId && !routeConvId) {
              navigate(`/chat/${convId}`, { replace: true })
            }
          }}
          onClose={async convId => {
            setVoiceOpen(false)
            await refreshConversations()
            if (convId) {
              api.get(`/api/conversations/${convId}/messages`).then(data => {
                setMessages(data.messages ?? [])
              }).catch(() => {})
            }
          }}
        />
      )}
    </div>
  )
}
