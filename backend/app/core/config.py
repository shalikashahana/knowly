"""
App configuration — reads from .env via pydantic-settings.
Access anywhere with:  from app.core.config import settings
"""
from __future__ import annotations

from typing import Annotated

from pydantic import field_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

DEFAULT_ALLOWED_ORIGINS = [
    "http://localhost:5173",
    "http://localhost:4173",
    "https://knowly-seven.vercel.app",
]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    # ── Gemini ────────────────────────────────────────────────────────────────
    gemini_api_key: str = ""
    gemini_chat_model: str = "gemini-2.5-flash"
    gemini_embed_model: str = "text-embedding-004"

    # ── Supabase ──────────────────────────────────────────────────────────────
    supabase_url: str = ""
    supabase_service_role_key: str = ""

    # ── YouTube ───────────────────────────────────────────────────────────────
    youtube_api_key: str = ""

    # ── Firebase ──────────────────────────────────────────────────────────────
    firebase_service_account_path: str = "./firebase-service-account.json"

    # ── CORS ──────────────────────────────────────────────────────────────────
    # Stored as a comma-separated string in .env; parsed into a list below.
    allowed_origins: Annotated[list[str], NoDecode] = list(DEFAULT_ALLOWED_ORIGINS)

    @field_validator("gemini_chat_model", mode="before")
    @classmethod
    def _default_chat_model(cls, v: str | None) -> str:
        cleaned = (v or "").strip()
        return cleaned or "gemini-2.5-flash"

    @field_validator("gemini_embed_model", mode="before")
    @classmethod
    def _default_embed_model(cls, v: str | None) -> str:
        cleaned = (v or "").strip()
        return cleaned or "text-embedding-004"

    @field_validator("allowed_origins", mode="before")
    @classmethod
    def _parse_origins(cls, v: str | list[str]) -> list[str]:
        if isinstance(v, list):
            parsed = [origin.strip().rstrip("/") for origin in v if origin and origin.strip()]
        else:
            parsed = [origin.strip().rstrip("/") for origin in v.split(",") if origin.strip()]
        return parsed or list(DEFAULT_ALLOWED_ORIGINS)


settings = Settings()
