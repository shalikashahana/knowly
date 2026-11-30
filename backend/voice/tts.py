"""
Text-to-Speech (TTS) using Google Gemini (`GEMINI_VOICE_API_KEY` only).

How Text-to-Speech works (in simple words):
1. The frontend cleans the AI's answer (removes markdown, code, URLs, citations)
   and splits it into short sentences (<= 180 chars) so playback starts fast.
2. Each sentence is sent here (up to 200 characters max per request).
3. A dedicated Gemini client (authenticated strictly with `GEMINI_VOICE_API_KEY`)
   generates raw 24 kHz PCM audio using `gemini-2.5-flash-preview-tts`.
4. We wrap the raw PCM bytes in a standard 44-byte WAV header so browsers can play it.
"""
from __future__ import annotations

import io
import logging
import os
import re
import time
import wave

from google.genai import types

from voice.stt import VoiceServiceError, get_voice_genai_client

logger = logging.getLogger("knowly.voice.tts")

MAX_TTS_CHARS = 200
DEFAULT_TTS_MODEL = "gemini-2.5-flash-preview-tts"
DEFAULT_TTS_VOICE = "Kore"


def _pcm_to_wav(raw_bytes: bytes, mime_type: str) -> bytes:
    """Wrap raw 16-bit mono PCM bytes from Gemini TTS in a standard WAV container."""
    if raw_bytes.startswith(b"RIFF"):
        return raw_bytes

    rate = 24000
    match = re.search(r"rate=(\d+)", mime_type or "")
    if match:
        rate = int(match.group(1))

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)  # 16-bit (L16)
        wf.setframerate(rate)
        wf.writeframes(raw_bytes)
    return buf.getvalue()


def synthesize_speech(text: str) -> bytes:
    """
    Convert a short text snippet (<= 200 chars) into WAV audio bytes via Gemini TTS.
    Uses ONLY `GEMINI_VOICE_API_KEY`. Retries once on transient errors.
    """
    cleaned = " ".join((text or "").strip().split())
    if not cleaned:
        raise VoiceServiceError(400, "Text cannot be empty.")

    if len(cleaned) > MAX_TTS_CHARS:
        raise VoiceServiceError(
            400,
            f"Text exceeds the {MAX_TTS_CHARS}-character limit for a single speech request (got {len(cleaned)}).",
        )

    model = DEFAULT_TTS_MODEL
    voice_name = DEFAULT_TTS_VOICE
    client = get_voice_genai_client()

    config = types.GenerateContentConfig(
        response_modalities=["AUDIO"],
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name=voice_name)
            )
        ),
    )

    last_exc: Exception | None = None
    for attempt in range(2):  # Initial try + 1 exponential backoff retry
        try:
            resp = client.models.generate_content(
                model=model,
                contents=f"Read the following text aloud verbatim:\n\n{cleaned}",
                config=config,
            )
            part = resp.candidates[0].content.parts[0].inline_data
            raw_bytes = getattr(part, "data", b"") or b""
            if not raw_bytes:
                raise VoiceServiceError(502, "Gemini TTS returned empty audio.")
            return _pcm_to_wav(raw_bytes, getattr(part, "mime_type", ""))
        except VoiceServiceError:
            raise
        except Exception as exc:
            last_exc = exc
            msg = str(exc)
            logger.warning("Gemini TTS attempt %d failed: %s", attempt + 1, type(exc).__name__)
            if "401" in msg or "403" in msg or "API_KEY_INVALID" in msg:
                raise VoiceServiceError(502, "GEMINI_VOICE_API_KEY is invalid or rejected.") from exc
            if "404" in msg or "NOT_FOUND" in msg:
                raise VoiceServiceError(400, "Configured GEMINI_TTS_MODEL is not available.") from exc
            if "429" in msg or "RESOURCE_EXHAUSTED" in msg:
                if attempt == 0 and "PerDay" not in msg:
                    time.sleep(1.0)
                    continue
                raise VoiceServiceError(429, "Gemini voice limit reached, using backup voice.") from exc
            if attempt == 0:
                time.sleep(0.5)

    raise VoiceServiceError(504, "Text-to-speech request timed out or is temporarily busy.") from last_exc
