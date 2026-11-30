"""
/api/livekit/token — Issues short-lived LiveKit room tokens with explicit agent dispatch.
Protected with Firebase Auth (`CurrentUser`).
"""
from __future__ import annotations

import json
import logging
import os
from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, status
from livekit import api as lk_api
from pydantic import BaseModel

from app.core.db import create_conversation, get_conversation
from app.core.deps import CurrentUser
from app.core.limiter import limiter

logger = logging.getLogger("knowly.livekit")

router = APIRouter()

DEFAULT_AGENT_NAME = "knowly-voice-agent"
TOKEN_TTL_MINUTES = 15


class LiveKitTokenRequest(BaseModel):
    conversation_id: UUID | None = None


@router.post("/token", summary="Create a LiveKit room token and dispatch the voice agent")
@limiter.limit("20/minute")
async def create_livekit_token(
    request: Request,
    user: CurrentUser,
    body: LiveKitTokenRequest | None = None,
) -> dict[str, Any]:
    livekit_url = (os.getenv("LIVEKIT_URL") or "").strip()
    api_key = (os.getenv("LIVEKIT_API_KEY") or "").strip()
    api_secret = (os.getenv("LIVEKIT_API_SECRET") or "").strip()
    agent_name = (os.getenv("LIVEKIT_AGENT_NAME") or DEFAULT_AGENT_NAME).strip()

    if not livekit_url or not api_key or not api_secret:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LiveKit voice service is not configured on the server.",
        )

    conv_id_req = body.conversation_id if body else None
    if conv_id_req:
        conv = get_conversation(str(conv_id_req), user.uid)
        if not conv:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Conversation not found.",
            )
    else:
        conv = create_conversation(user_id=user.uid, title="Voice conversation")

    conversation_id = str(conv["id"])
    room_name = f"knowly-{user.uid[:8]}-{uuid4().hex[:10]}"
    meta_json = json.dumps({"conversation_id": conversation_id, "uid": user.uid})

    token = (
        lk_api.AccessToken(api_key, api_secret)
        .with_identity(user.uid)
        .with_name(user.name or user.email or "Knowly User")
        .with_ttl(timedelta(minutes=TOKEN_TTL_MINUTES))
        .with_metadata(meta_json)
        .with_attributes({"conversation_id": conversation_id})
        .with_grants(
            lk_api.VideoGrants(
                room_join=True,
                room=room_name,
                can_publish=True,
                can_subscribe=True,
                can_publish_data=True,
            )
        )
        .with_room_config(
            lk_api.RoomConfiguration(
                agents=[
                    lk_api.RoomAgentDispatch(
                        agent_name=agent_name,
                        metadata=meta_json,
                    )
                ]
            )
        )
    )

    jwt = token.to_jwt()
    logger.info(
        "LiveKit token created (uid=%s, room=%s, conv=%s, agent=%s)",
        user.uid,
        room_name,
        conversation_id,
        agent_name,
    )

    return {
        "token": jwt,
        "url": livekit_url,
        "conversation_id": conversation_id,
        "room_name": room_name,
    }
