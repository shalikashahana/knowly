"""
/api/conversations — List, read messages, rename, and delete conversations.
All routes require a verified Firebase user and scope data by `user.uid`.
"""
from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, status
from pydantic import BaseModel, Field

from app.core.db import (
    delete_conversation,
    get_conversation,
    list_conversations,
    list_messages,
    update_conversation_title,
)
from app.core.deps import CurrentUser

router = APIRouter()


class RenameConversationRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=120)


@router.get("", summary="List my conversations")
async def get_my_conversations(user: CurrentUser) -> dict[str, list[dict[str, Any]]]:
    convs = list_conversations(user.uid)
    return {"conversations": convs}


@router.get("/{conversation_id}/messages", summary="Get conversation messages")
async def get_conversation_messages(
    conversation_id: UUID,
    user: CurrentUser,
) -> dict[str, Any]:
    conv_id = str(conversation_id)
    conv = get_conversation(conv_id, user.uid)
    if not conv:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found.",
        )
    msgs = list_messages(conv_id, user.uid)
    return {"conversation": conv, "messages": msgs}


@router.patch("/{conversation_id}", summary="Rename a conversation")
async def rename_conversation(
    conversation_id: UUID,
    body: RenameConversationRequest,
    user: CurrentUser,
) -> dict[str, Any]:
    title = body.title.strip()
    if not title:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Title cannot be empty.",
        )
    updated = update_conversation_title(str(conversation_id), user.uid, title)
    if not updated:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found.",
        )
    return {"conversation": updated}


@router.delete("/{conversation_id}", summary="Delete a conversation")
async def remove_conversation(
    conversation_id: UUID,
    user: CurrentUser,
) -> dict[str, Any]:
    deleted = delete_conversation(str(conversation_id), user.uid)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found.",
        )
    return {"deleted": True, "id": str(conversation_id)}
