/**
 * Knowly API client.
 *
 * Usage:
 *   import { api } from '@/lib/api'
 *   const data = await api.get('/api/me')
 *   const result = await api.post('/api/chat', { message: '...' })
 *
 * - Single API URL helper: reads `import.meta.env.VITE_API_URL`, strips trailing
 *   slashes, and only falls back to http://localhost:8000 in `import.meta.env.DEV`.
 * - In production builds without VITE_API_URL, logs an error and surfaces
 *   `API_CONFIG_ERROR` in the UI instead of silently calling localhost.
 * - Handles Render free-tier cold starts: shows "Waking up the server" after 5s
 *   and allows up to 60s for the first request.
 * - Automatically attaches `Authorization: Bearer <Firebase ID token>`.
 */

const FIRST_REQUEST_TIMEOUT_MS = 60_000
const NORMAL_REQUEST_TIMEOUT_MS = 30_000
const UPLOAD_TIMEOUT_MS = 120_000
const WAKING_THRESHOLD_MS = 5_000

/* ── Single API URL helper ────────────────────────────────────────────────── */
function resolveApiConfig() {
  const raw = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')
  if (raw) {
    // Guard against accidentally pasting http://localhost:8000 into Vercel env vars
    if (!import.meta.env.DEV && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(raw)) {
      const msg =
        'VITE_API_URL is set to localhost in a production build. Update VITE_API_URL in Vercel to your public Render URL and redeploy.'
      console.error(`[Knowly] ${msg}`)
      return { baseUrl: '', configError: msg }
    }
    return { baseUrl: raw, configError: null }
  }
  if (import.meta.env.DEV) {
    return { baseUrl: 'http://localhost:8000', configError: null }
  }
  const msg =
    'VITE_API_URL is not configured for this production build. Set VITE_API_URL in Vercel Environment Variables and redeploy.'
  console.error(`[Knowly] ${msg}`)
  return { baseUrl: '', configError: msg }
}

const { baseUrl: BASE_URL, configError: _CONFIG_ERROR } = resolveApiConfig()

export const API_CONFIG_ERROR = _CONFIG_ERROR

export function getApiBaseUrl() {
  return BASE_URL
}

export function buildApiUrl(path) {
  if (_CONFIG_ERROR) {
    throw new ApiError(0, _CONFIG_ERROR, null)
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  return `${BASE_URL}${normalizedPath}`
}

/* ── Cold-start / "Waking up the server" state ────────────────────────────── */
let _serverAwake = false
let _slowRequests = 0
const _wakingListeners = new Set()

function _notifyWaking() {
  const waking = _slowRequests > 0
  for (const listener of _wakingListeners) {
    try {
      listener(waking)
    } catch {
      // ignore subscriber errors
    }
  }
}

export function isServerWaking() {
  return _slowRequests > 0
}

export function subscribeServerWaking(listener) {
  _wakingListeners.add(listener)
  listener(isServerWaking())
  return () => {
    _wakingListeners.delete(listener)
  }
}

function _startWakingTimer() {
  if (_serverAwake) {
    return () => {}
  }
  let triggered = false
  const timerId = setTimeout(() => {
    triggered = true
    _slowRequests += 1
    _notifyWaking()
  }, WAKING_THRESHOLD_MS)

  return (serverResponded = false) => {
    clearTimeout(timerId)
    if (serverResponded) {
      _serverAwake = true
    }
    if (triggered) {
      _slowRequests = Math.max(0, _slowRequests - 1)
      _notifyWaking()
    }
  }
}

/* ── Token getter — set once at app boot by AuthProvider ──────────────────── */
let _getToken = async () => null

export function setTokenGetter(fn) {
  _getToken = fn
}

/* ── Error class ──────────────────────────────────────────────────────────── */
export class ApiError extends Error {
  constructor(status, message, body) {
    super(message)
    this.name   = 'ApiError'
    this.status = status
    this.body   = body
  }
}

/* ── Core fetch wrapper ───────────────────────────────────────────────────── */
async function request(method, path, body, _retried = false) {
  const url = buildApiUrl(path)
  const token = await _getToken(_retried)

  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }

  const controller = new AbortController()
  const timeoutMs = _serverAwake ? NORMAL_REQUEST_TIMEOUT_MS : FIRST_REQUEST_TIMEOUT_MS
  let timedOut = false
  const timeoutId = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  const stopWaking = _startWakingTimer()
  let res
  try {
    res = await fetch(url, {
      method,
      headers,
      signal: controller.signal,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
    stopWaking(true)
  } catch (err) {
    stopWaking(false)
    if (err.name === 'AbortError' && timedOut) {
      throw new ApiError(
        408,
        'The server took too long to respond. If it was sleeping, please try again in a moment.',
        null
      )
    }
    throw new ApiError(0, err.message || 'Network error while contacting the server.', null)
  } finally {
    clearTimeout(timeoutId)
  }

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
  const url = buildApiUrl(path)
  const token = await _getToken()

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.timeout = UPLOAD_TIMEOUT_MS
    if (token) {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    }

    const stopWaking = _startWakingTimer()

    xhr.upload.onprogress = evt => {
      if (evt.lengthComputable && typeof onProgress === 'function') {
        onProgress(Math.round((evt.loaded / evt.total) * 100))
      }
    }

    xhr.onload = () => {
      stopWaking(true)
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

    xhr.ontimeout = () => {
      stopWaking(false)
      reject(new ApiError(408, 'Upload timed out. Please try again.', null))
    }

    xhr.onerror = () => {
      stopWaking(false)
      reject(new ApiError(0, 'Network error during upload', null))
    }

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
  const url = buildApiUrl('/api/chat')

  const doFetch = async (forceRefresh = false) => {
    const token = await _getToken(forceRefresh)
    return fetch(url, {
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

  const stopWaking = _startWakingTimer()
  let res
  try {
    res = await doFetch(false)
    if (res.status === 401) {
      res = await doFetch(true)
    }
    stopWaking(true)
  } catch (err) {
    stopWaking(false)
    throw err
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
  const url = buildApiUrl('/api/voice/transcribe')
  const token = await _getToken(_retried)
  const formData = new FormData()
  formData.append('file', blob, filename)

  const stopWaking = _startWakingTimer()
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData,
    })
    stopWaking(true)
  } catch (err) {
    stopWaking(false)
    throw err
  }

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
  const url = buildApiUrl('/api/voice/speak')
  const token = await _getToken(_retried)

  const stopWaking = _startWakingTimer()
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ text }),
      signal,
    })
    stopWaking(true)
  } catch (err) {
    stopWaking(false)
    throw err
  }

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
