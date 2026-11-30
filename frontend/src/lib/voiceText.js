/**
 * Helpers for preparing AI answers for Text-to-Speech (TTS).
 *
 * Groq Orpheus TTS accepts at most 200 characters per request, so we:
 * 1. Strip markdown formatting, code blocks, URLs, and citation tags like [1].
 * 2. Split the clean prose into sentences of at most 180 characters.
 */

const MAX_SENTENCE_CHARS = 180

/** Call directly inside the button click handler to unlock browser audio + TTS. */
export function unlockAudioPlayback() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext
    if (AudioCtx) {
      const ctx = new AudioCtx()
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {})
      }
      const buffer = ctx.createBuffer(1, 1, 22050)
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.connect(ctx.destination)
      source.start(0)
      setTimeout(() => ctx.close().catch(() => {}), 250)
    }
  } catch {
    // Ignore if AudioContext is blocked or unsupported
  }

  try {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.resume()
      const primer = new SpeechSynthesisUtterance('')
      primer.volume = 0
      window.speechSynthesis.speak(primer)
    }
  } catch {
    // Ignore if speechSynthesis is unavailable
  }
}

/** Remove markdown syntax, code blocks, URLs, and [1] citation markers. */
export function cleanTextForSpeech(rawText) {
  if (!rawText) return ''

  let text = rawText
    // Remove fenced code blocks completely (not pleasant to listen to)
    .replace(/```[\s\S]*?```/g, ' Code snippet omitted. ')
    // Remove inline code backticks while keeping the identifier
    .replace(/`([^`]+)`/g, '$1')
    // Replace markdown images with alt text or nothing
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    // Replace markdown links [label](url) with just the label
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    // Remove raw URLs
    .replace(/https?:\/\/\S+/g, '')
    // Remove citation markers like [1], [2], [1, 2]
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, '')
    // Remove emojis and variation selectors so TTS doesn't read them awkwardly
    .replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '')
    // Remove markdown headings, bold/italic, blockquotes, and bullet markers
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/^\s*>\s+/gm, '')
    .replace(/[*_~]+/g, '')
    // Collapse whitespace
    .replace(/\s+/g, ' ')
    .trim()

  return text
}

/**
 * Split cleaned text into chunks of at most `maxLen` characters (default 180),
 * preferring natural sentence boundaries.
 */
export function splitIntoSpeechChunks(rawText, maxLen = MAX_SENTENCE_CHARS) {
  const cleaned = cleanTextForSpeech(rawText)
  if (!cleaned) return []

  // Split on sentence-ending punctuation followed by whitespace
  const sentences = cleaned.split(/(?<=[.!?])\s+/)
  const chunks = []

  for (const sentence of sentences) {
    const s = sentence.trim()
    if (!s) continue

    if (s.length <= maxLen) {
      chunks.push(s)
      continue
    }

    // Sentence exceeds maxLen — split on commas/spaces cleanly
    const words = s.split(/\s+/)
    let current = ''
    for (const word of words) {
      if (!current) {
        current = word.length > maxLen ? word.slice(0, maxLen) : word
      } else if (current.length + 1 + word.length <= maxLen) {
        current += ' ' + word
      } else {
        chunks.push(current)
        current = word.length > maxLen ? word.slice(0, maxLen) : word
      }
    }
    if (current) chunks.push(current)
  }

  return chunks
}
