"""
/api/v1/health – versioned health endpoint.
The root /health is defined in main.py for quick ops checks.
"""
from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter()


class HealthResponse(BaseModel):
    status: str
    version: str = "0.1.0"
    services: dict[str, str] = {}


@router.get("", response_model=HealthResponse, summary="Versioned health check")
async def health_check() -> HealthResponse:
    """
    Returns the API status and (later) the connectivity status of each
    downstream service (Supabase, Gemini, Firebase).
    """
    return HealthResponse(
        status="ok",
        services={
            "supabase": "not_configured",
            "gemini":   "not_configured",
            "firebase": "not_configured",
            "youtube":  "not_configured",
        },
    )
