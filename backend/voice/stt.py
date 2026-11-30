"""
Speech-to-Text (STT) using Google Gemini (`GEMINI_VOICE_API_KEY` only).

How Speech-to-Text works (in simple words):
1. The browser records your microphone audio (e.g. a .webm clip) and uploads it here.
2. We validate the format and size (<= 10 MB), then send the audio bytes to a separate
   Gemini client authenticated strictly with `GEMINI_VOICE_API_KEY`.
3. Gemini listens to the audio waveform and returns the spoken words as plain text.
4. No audio is ever stored on disk or in the database.
"""
from __future__ import annotations

import logging
import os
import time
from pathlib import Path

from google import genai
from google.genai import types

logger = logging.getLogger("knowly.voice.stt")

ALLOWED_AUDIO_EXTENSIONS = {".webm", ".ogg", ".wav", ".mp3", ".mp4"}
AUDIO_MIME_TYPES = {
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".mp3": "audio/mp3",
    ".mp4": "audio/mp4",
}
MAX_AUDIO_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB
DEFAULT_STT_MODEL = "gemini-2.5-flash"


class VoiceServiceError(Exception):
    """Typed error mapped cleanly to HTTP status codes in the FastAPI route."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def get_voice_genai_client() -> genai.Client:
    """Legacy fallback Gemini client (only used if VITE_VOICE_ENGINE=legacy)."""
    voice_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    if not voice_key:
        raise VoiceServiceError(
            503,
            "Legacy voice service is not configured (missing GEMINI_API_KEY).",
        )
    return genai.Client(
        api_key=voice_key,
        http_options=types.HttpOptions(api_version="v1beta"),
    )


def transcribe_audio(audio_bytes: bytes, file_name: str) -> str:
    """
    Transcribe uploaded audio bytes using Gemini (`GEMINI_VOICE_API_KEY` only).
    Retries once on transient errors.
    """
    ext = Path(file_name or "audio.webm").suffix.lower()
    if ext not in ALLOWED_AUDIO_EXTENSIONS:
        raise VoiceServiceError(
            400,
            f"Unsupported audio format '{ext}'. Allowed formats: webm, ogg, wav, mp3, mp4.",
        )

    if not audio_bytes:
        raise VoiceServiceError(400, "Uploaded audio file is empty.")

    if len(audio_bytes) > MAX_AUDIO_SIZE_BYTES:
        raise VoiceServiceError(413, "Audio file is too large. Maximum allowed size is 10 MB.")

    model = DEFAULT_STT_MODEL
    mime_type = AUDIO_MIME_TYPES.get(ext, "audio/webm")
    client = get_voice_genai_client()

    last_exc: Exception | None = None
    for attempt in range(2):  # Initial try + 1 exponential backoff retry
        try:
            resp = client.models.generate_content(
                model=model,
                contents=[
                    types.Part.from_bytes(data=audio_bytes, mime_type=mime_type),
                    "Transcribe the spoken words in this audio accurately. Return only the transcription text, nothing else.",
                ],
                config=types.GenerateContentConfig(temperature=0.0),
            )
            return (resp.text or "").strip()
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            logger.warning("Gemini STT attempt %d failed: %s", attempt + 1, type(exc).__name__)
            if "401" in msg or "403" in msg or "API_KEY_INVALID" in msg:
                raise VoiceServiceError(502, "GEMINI_VOICE_API_KEY is invalid or rejected.") from exc
            if "429" in msg or "RESOURCE_EXHAUSTED" in msg:
                # Daily quota exhausted won't clear in 1s; otherwise retry once with backoff
                if attempt == 0 and "PerDay" not in msg:
                    time.sleep(1.0)
                    continue
                raise VoiceServiceError(429, "Gemini voice limit reached, using backup voice.") from exc
            if attempt == 0:
                time.sleep(0.5)

    raise VoiceServiceError(504, "Speech recognition timed out or is temporarily busy.") from last_exc
