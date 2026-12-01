"""
/api/v1/health – versioned health endpoint.
The root /health is defined in main.py for quick ops checks.
"""
from fastapi import APIRouter
from pydantic import BaseModel

from app.core.firebase import is_firebase_configured

router = APIRouter()


class HealthResponse(BaseModel):
    status: str
    version: str = "0.1.0"
    firebase_configured: bool = False


@router.get("", response_model=HealthResponse, summary="Versioned health check")
async def health_check() -> HealthResponse:
    """Returns API status and whether Firebase Admin auth is configured."""
    return HealthResponse(
        status="ok",
        firebase_configured=is_firebase_configured(),
    )
