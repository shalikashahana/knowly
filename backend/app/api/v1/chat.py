"""
/api/chat — Protected SSE streaming RAG chat endpoint.
Rate-limited to 20 requests per minute per IP (embedding + LLM calls are expensive).
"""
from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.core.db import create_conversation, get_conversation
from app.core.deps import CurrentUser
from app.core.limiter import limiter
from app.services.rag_chat import stream_rag_chat

router = APIRouter()


class ChatRequest(BaseModel):
    conversation_id: UUID | None = None
    message: str = Field(..., min_length=1, max_length=16000)
    voice_mode: bool = False


def _derive_title(message: str) -> str:
    clean = " ".join(message.strip().split())
    if len(clean) <= 48:
        return clean or "New chat"
    return clean[:45].rstrip() + "..."


@router.post("", summary="Stream RAG chat response (SSE)")
@limiter.limit("20/minute")
async def chat_stream(request: Request, body: ChatRequest, user: CurrentUser) -> StreamingResponse:
    question = body.message.strip()
    if not question:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Message cannot be empty.",
        )

    if body.conversation_id:
        conv = get_conversation(str(body.conversation_id), user.uid)
        if not conv:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Conversation not found.",
            )
    else:
        conv = create_conversation(user_id=user.uid, title=_derive_title(question))

    return StreamingResponse(
        stream_rag_chat(
            user_id=user.uid,
            conversation_id=conv["id"],
            conversation_title=conv.get("title", "New chat"),
            question=question,
            voice_mode=body.voice_mode,
        ),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
