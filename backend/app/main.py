"""
Knowly – Backend entrypoint.
"""
from __future__ import annotations

import logging
import os
from pathlib import Path

from dotenv import load_dotenv

# Populate os.environ from backend/.env so os.getenv("GEMINI_VOICE_API_KEY") always works
load_dotenv(Path(__file__).resolve().parents[1] / ".env")

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware

from app.core.config import settings
from app.core.limiter import limiter
from app.api.v1.router import api_router
from app.api.v1.agent_routes import router as agent_router
from app.api.v1.chat import router as chat_router
from app.api.v1.conversations import router as conversations_router
from app.api.v1.documents import router as docs_router
from app.api.v1.livekit_routes import router as livekit_router
from app.api.v1.me import router as me_router
from app.api.v1.voice import router as voice_router

# ── Logging ───────────────────────────────────────────────────────────────────
logging.basicConfig(
    level=logging.INFO,
    format="%(levelname)s:     %(name)s - %(message)s",
)

# ── App factory ───────────────────────────────────────────────────────────────

def create_app() -> FastAPI:
    if not (os.getenv("LIVEKIT_URL") or "").strip():
        logging.getLogger("knowly.livekit").warning(
            "LIVEKIT_URL / LIVEKIT_API_KEY / LIVEKIT_API_SECRET not set; /api/livekit/token will return 503 until configured."
        )

    app = FastAPI(
        title="Knowly API",
        version="0.1.0",
        description="AI-powered document Q&A and YouTube tutorial discovery.",
        # Disable docs in production by reading an env flag if desired
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
    )

    # ── Global exception handler (keeps CORS headers on 500 responses) ─────────
    @app.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        logging.getLogger("knowly.api").exception("Unhandled server error: %s", exc)
        return JSONResponse(
            status_code=500,
            content={"detail": f"Internal server error: {type(exc).__name__}"},
        )

    # ── Rate limiting ──────────────────────────────────────────────────────────
    # Attach the limiter to the app state so slowapi can find it
    app.state.limiter = limiter

    @app.exception_handler(RateLimitExceeded)
    async def rate_limit_handler(request: Request, exc: RateLimitExceeded) -> JSONResponse:
        retry_after = getattr(exc, "retry_after", None) or 60
        return JSONResponse(
            status_code=429,
            content={"detail": f"Rate limit exceeded. Please retry after {retry_after} seconds."},
            headers={"Retry-After": str(retry_after)},
        )

    app.add_middleware(SlowAPIMiddleware)

    # ── CORS ──────────────────────────────────────────────────────────────────
    # Only allow the configured frontend origins — no wildcard in production
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.allowed_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Accept"],
    )

    # ── Routers ───────────────────────────────────────────────────────────────
    app.include_router(api_router, prefix="/api/v1")
    app.include_router(me_router, prefix="/api/me", tags=["auth"])
    app.include_router(docs_router, prefix="/api/documents", tags=["documents"])
    app.include_router(chat_router, prefix="/api/chat", tags=["chat"])
    app.include_router(conversations_router, prefix="/api/conversations", tags=["conversations"])
    app.include_router(voice_router, prefix="/api/voice", tags=["voice"])
    app.include_router(livekit_router, prefix="/api/livekit", tags=["livekit"])
    app.include_router(agent_router, prefix="/api/agent", tags=["agent"])

    # ── Root health (plain GET /health for Render health checks) ──────────────
    @app.get("/health", tags=["health"], summary="Health check")
    async def health() -> dict:
        return {"status": "ok", "version": app.version}

    return app


app = create_app()
