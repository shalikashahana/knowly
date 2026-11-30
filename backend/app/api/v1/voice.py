"""
/api/voice — Protected endpoints for Gemini Speech-to-Text and Text-to-Speech.
Uses ONLY GEMINI_VOICE_API_KEY (never GEMINI_API_KEY).
"""
from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.core.deps import CurrentUser
from app.core.limiter import limiter
from voice.stt import VoiceServiceError, transcribe_audio
from voice.tts import MAX_TTS_CHARS, synthesize_speech

router = APIRouter()


class SpeakRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=MAX_TTS_CHARS)


@router.post("/transcribe", summary="Transcribe audio with Gemini")
@limiter.limit("30/minute")
async def transcribe_endpoint(
    request: Request,
    user: CurrentUser,
    file: UploadFile = File(...),
) -> dict[str, str]:
    """
    Accepts webm/ogg/wav/mp3/mp4 audio (max 10 MB), transcribes with Gemini,
    and returns {"text": "..."}. Audio is never stored on disk.
    """
    audio_bytes = await file.read()
    try:
        text = transcribe_audio(audio_bytes, file.filename or "audio.webm")
        return {"text": text}
    except VoiceServiceError as exc:
        headers = {"Retry-After": "60"} if exc.status_code == 429 else None
        raise HTTPException(status_code=exc.status_code, detail=exc.message, headers=headers) from exc


@router.post("/speak", summary="Synthesize speech (WAV) with Gemini TTS")
@limiter.limit("60/minute")
async def speak_endpoint(
    request: Request,
    body: SpeakRequest,
    user: CurrentUser,
) -> Response:
    """
    Accepts {"text": "..."} (max 200 chars) and returns audio/wav bytes.
    """
    try:
        wav_bytes = synthesize_speech(body.text)
        return Response(
            content=wav_bytes,
            media_type="audio/wav",
            headers={"Cache-Control": "no-store"},
        )
    except VoiceServiceError as exc:
        headers = {"Retry-After": "60"} if exc.status_code == 429 else None
        raise HTTPException(status_code=exc.status_code, detail=exc.message, headers=headers) from exc
