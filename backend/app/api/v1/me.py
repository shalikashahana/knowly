"""
GET /api/v1/me — returns the authenticated user's profile.

This endpoint exists primarily for auth smoke-testing:
  curl -H "Authorization: Bearer <token>" http://localhost:8000/api/v1/me
"""
from fastapi import APIRouter
from pydantic import BaseModel

from app.core.deps import CurrentUser

router = APIRouter()


class MeResponse(BaseModel):
    uid:   str
    email: str | None
    name:  str | None


@router.get("", response_model=MeResponse, summary="Current user profile")
async def get_me(user: CurrentUser) -> MeResponse:
    """Returns the Firebase uid, email, and display name from the verified ID token."""
    return MeResponse(uid=user.uid, email=user.email, name=user.name)
