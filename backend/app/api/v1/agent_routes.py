"""
/api/agent/* — Internal routes called ONLY by the LiveKit Python voice agent.
Protected by `X-Agent-Secret == AGENT_SHARED_SECRET` (constant-time compare).
"""
from __future__ import annotations

import hmac
import logging
import os
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field

from app.core.db import (
    create_message,
    get_conversation,
    update_conversation_title,
)
from app.core.limiter import limiter
from app.services.rag_chat import retrieve_context
from app.services.youtube import search_tutorials

logger = logging.getLogger("knowly.agent_api")


def verify_agent_secret(
    request: Request,
    x_agent_secret: str | None = Header(default=None, alias="X-Agent-Secret"),
) -> None:
    expected = (os.getenv("AGENT_SHARED_SECRET") or "").strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AGENT_SHARED_SECRET is not configured on the server.",
        )
    if not x_agent_secret or not hmac.compare_digest(x_agent_secret, expected):
        logger.warning(
            "[Agent API] Rejected %s %s: invalid or missing X-Agent-Secret",
            request.method,
            request.url.path,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid agent credentials.",
        )
    logger.info("[Agent API] %s %s authenticated", request.method, request.url.path)


router = APIRouter(dependencies=[Depends(verify_agent_secret)])


class RetrieveRequest(BaseModel):
    uid: str = Field(..., min_length=1, max_length=128)
    query: str = Field(..., min_length=1, max_length=2000)


class VideosRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=300)


class SaveTurnRequest(BaseModel):
    uid: str = Field(..., min_length=1, max_length=128)
    conversation_id: UUID
    role: Literal["user", "assistant"]
    content: str = Field(..., min_length=1, max_length=16000)
    sources: list[dict[str, Any]] = Field(default_factory=list)
    videos: list[dict[str, Any]] = Field(default_factory=list)


@router.post("/retrieve", summary="Retrieve user-scoped RAG chunks for the voice agent")
@limiter.limit("60/minute")
async def agent_retrieve(request: Request, body: RetrieveRequest) -> dict[str, Any]:
    sources = retrieve_context(body.query.strip(), body.uid.strip())
    logger.info("Agent retrieve (uid=%s, hits=%d)", body.uid, len(sources))
    return {"sources": sources}


@router.post("/videos", summary="Search YouTube tutorials for the voice agent")
@limiter.limit("30/minute")
async def agent_videos(request: Request, body: VideosRequest) -> dict[str, Any]:
    videos = search_tutorials(body.query.strip(), max_results=3)
    logger.info("Agent videos (query=%r, count=%d)", body.query, len(videos))
    return {"videos": videos}


@router.post("/save", summary="Save a voice conversation turn in Supabase")
@limiter.limit("120/minute")
async def agent_save(request: Request, body: SaveTurnRequest) -> dict[str, Any]:
    conv_id = str(body.conversation_id)
    conv = get_conversation(conv_id, body.uid)
    if not conv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found for this user.",
        )

    msg = create_message(
        conversation_id=conv_id,
        user_id=body.uid,
        role=body.role,
        content=body.content.strip(),
        sources=body.sources,
        videos=body.videos,
    )

    # Set a meaningful conversation title from the first spoken user message
    if body.role == "user" and conv.get("title") in ("Voice conversation", "New chat", None, ""):
        clean = " ".join(body.content.strip().split())
        title = clean if len(clean) <= 48 else clean[:45].rstrip() + "..."
        if title:
            update_conversation_title(conv_id, body.uid, title)

    logger.info("Agent saved %s turn (uid=%s, conv=%s)", body.role, body.uid, conv_id)
    return {"message": msg}
