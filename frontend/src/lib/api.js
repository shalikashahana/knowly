/**
 * Knowly API client.
 *
 * Usage:
 *   import { api } from '@/lib/api'
 *   const data = await api.get('/api/me')
 *   const result = await api.post('/api/chat', { message: '...' })
 *
 * - Automatically attaches `Authorization: Bearer <Firebase ID token>`
 * - Throws a typed ApiError on non-2xx responses so callers can handle them
 * - getToken is injected lazily to avoid circular imports with AuthContext
 */

const BASE_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:8000'

/* ── Token getter — set once at app boot by AuthProvider ──────────────────── */
let _getToken = async () => null

export function setTokenGetter(fn) {
  _getToken = fn
}

/* ── Error class ──────────────────────────────────────────────────────────── */
export class ApiError extends Error {
  constructor(status, message, body) {
    super(message)
    this.name    = 'ApiError'
    this.status  = status
    this.body    = body
  }
}

/* ── Core fetch wrapper ───────────────────────────────────────────────────── */
async function request(method, path, body, _retried = false) {
  const token = await _getToken(_retried)

  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })

  // Retry once with a force-refreshed token if the backend returned 401
  if (res.status === 401 && !_retried) {
    const freshToken = await _getToken(true)
    if (freshToken) {
      return request(method, path, body, true)
    }
  }

  // Parse JSON response (or fall back to text)
  let data
  const ct = res.headers.get('content-type') ?? ''
  if (ct.includes('application/json')) {
    data = await res.json()
  } else {
    data = await res.text()
  }

  if (!res.ok) {
    const message =
      (typeof data === 'object' && data?.detail) ? data.detail :
      (typeof data === 'string' && data)         ? data         :
      `HTTP ${res.status}`
    throw new ApiError(res.status, message, data)
  }

  return data
}

/* ── Multipart upload with progress (XMLHttpRequest) ──────────────────────── */
async function upload(path, formData, onProgress) {
  const token = await _getToken()

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${BASE_URL}${path}`)
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }

    xhr.upload.onprogress = evt => {
      if (evt.lengthComputable && typeof onProgress === 'function') {
        onProgress(Math.round((evt.loaded / evt.total) * 100))
      }
    }

    xhr.onload = () => {
      let data
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        data = xhr.responseText
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data)
      } else {
        const message =
          (typeof data === 'object' && data?.detail) ? data.detail :
          (typeof data === 'string' && data)         ? data         :
          `HTTP ${xhr.status}`
        reject(new ApiError(xhr.status, message, data))
      }
    }

    xhr.onerror = () => reject(new ApiError(0, 'Network error during upload', null))
    xhr.send(formData)
  })
}

/* ── SSE Streaming Chat ──────────────────────────────────────────────────── */
async function streamChat({
  conversationId,
  message,
  voiceMode = false,
  signal,
  onMeta,
  onToken,
  onVideosLoading,
  onVideos,
  onDone,
  onError,
}) {
  const doFetch = async (forceRefresh = false) => {
    const token = await _getToken(forceRefresh)
    return fetch(`${BASE_URL}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        conversation_id: conversationId ?? null,
        message,
        voice_mode: Boolean(voiceMode),
      }),
      signal,
    })
  }

  let res = await doFetch(false)
  if (res.status === 401) {
    res = await doFetch(true)
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const errJson = await res.json()
      if (errJson?.detail) detail = errJson.detail
    } catch {
      // ignore parse failure
    }
    throw new ApiError(res.status, detail, null)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const frames = buffer.split('\n\n')
    buffer = frames.pop() ?? ''

    for (const frame of frames) {
      if (!frame.trim()) continue
      let eventName = 'message'
      let dataLine = ''

      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim()
        }
      }

      if (!dataLine) continue
      let payload
      try {
        payload = JSON.parse(dataLine)
      } catch {
        continue
      }

      if (eventName === 'meta') onMeta?.(payload)
      else if (eventName === 'token') onToken?.(payload.text ?? '')
      else if (eventName === 'videos_loading') onVideosLoading?.(!!payload.loading)
      else if (eventName === 'videos') onVideos?.(payload.videos ?? [])
      else if (eventName === 'done') onDone?.(payload)
      else if (eventName === 'error') onError?.(payload.message ?? 'Stream error')
    }
  }
}

/* ── Voice Mode: STT & TTS ───────────────────────────────────────────────── */
async function transcribeAudio(blob, filename = 'recording.webm', _retried = false) {
  const token = await _getToken(_retried)
  const formData = new FormData()
  formData.append('file', blob, filename)

  const res = await fetch(`${BASE_URL}/api/voice/transcribe`, {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  })

  if (res.status === 401 && !_retried) {
    const fresh = await _getToken(true)
    if (fresh) return transcribeAudio(blob, filename, true)
  }

  let data = null
  try {
    data = await res.json()
  } catch {
    data = null
  }

  if (!res.ok) {
    throw new ApiError(res.status, data?.detail || `HTTP ${res.status}`, data)
  }
  return data
}

async function synthesizeSpeech(text, signal, _retried = false) {
  const token = await _getToken(_retried)
  const res = await fetch(`${BASE_URL}/api/voice/speak`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ text }),
    signal,
  })

  if (res.status === 401 && !_retried) {
    const fresh = await _getToken(true)
    if (fresh) return synthesizeSpeech(text, signal, true)
  }

  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const errJson = await res.json()
      if (errJson?.detail) detail = errJson.detail
    } catch {
      // ignore non-JSON error
    }
    throw new ApiError(res.status, detail, null)
  }

  return res.blob()
}

async function getLiveKitToken(conversationId) {
  return request('POST', '/api/livekit/token', {
    conversation_id: conversationId ?? null,
  })
}

/* ── Public API ───────────────────────────────────────────────────────────── */
export const api = {
  get:              (path)                       => request('GET',    path),
  post:             (path, body)                 => request('POST',   path, body),
  put:              (path, body)                 => request('PUT',    path, body),
  patch:            (path, body)                 => request('PATCH',  path, body),
  delete:           (path)                       => request('DELETE', path),
  upload:           (path, formData, onProgress) => upload(path, formData, onProgress),
  streamChat,
  transcribeAudio,
  synthesizeSpeech,
  getLiveKitToken,
}
