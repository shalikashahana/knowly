"""
Gemini API key rotation pool.

Reads `GEMINI_API_KEY` (primary) and `GEMINI_FALLBACK_API_KEYS` (comma-separated backups).
If any key hits quota/rate-limit (429 / RESOURCE_EXHAUSTED) or is rejected,
we automatically rotate to the next key without failing the user's request.
Never logs or prints any key value.
"""
from __future__ import annotations

import logging
import os
import threading
from collections.abc import Callable
from typing import TypeVar

from google import genai
from google.genai import types

from app.core.config import settings

logger = logging.getLogger("knowly.gemini_pool")

T = TypeVar("T")

_lock = threading.Lock()
_active_idx = 0


def _get_key_pool() -> list[str]:
    keys: list[str] = []
    primary = (os.getenv("GEMINI_API_KEY") or settings.gemini_api_key or "").strip()
    if primary:
        keys.append(primary)

    raw_fallbacks = os.getenv("GEMINI_FALLBACK_API_KEYS") or ""
    for item in raw_fallbacks.split(","):
        k = item.strip()
        if k and k not in keys:
            keys.append(k)
    return keys


def _is_key_failover_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return any(
        token in msg
        for token in (
            "429",
            "resource_exhausted",
            "quota",
            "rate",
            "api_key_invalid",
            "401",
            "403",
        )
    )


def get_active_gemini_client() -> tuple[genai.Client, int, int]:
    """Return (client, current_index, pool_size)."""
    keys = _get_key_pool()
    if not keys:
        raise RuntimeError("GEMINI_API_KEY is not configured in backend/.env")

    with _lock:
        idx = _active_idx % len(keys)
    client = genai.Client(
        api_key=keys[idx],
        http_options=types.HttpOptions(
            api_version="v1beta",
            retry_options=types.HttpRetryOptions(attempts=1),
        ),
    )
    return client, idx, len(keys)


def advance_gemini_key(failed_idx: int, pool_size: int) -> int:
    """Advance the shared active key index after a quota/auth failure."""
    global _active_idx
    with _lock:
        if (_active_idx % pool_size) == failed_idx:
            _active_idx = (failed_idx + 1) % pool_size
        next_idx = _active_idx % pool_size
    logger.warning("Rotating Gemini API key (#%d -> #%d of %d)", failed_idx + 1, next_idx + 1, pool_size)
    return next_idx


def run_with_gemini_rotation(fn: Callable[[genai.Client], T]) -> T:
    """
    Execute `fn(client)` with automatic failover across all configured Gemini keys
    on quota/rate-limit/key errors.
    """
    keys = _get_key_pool()
    if not keys:
        raise RuntimeError("GEMINI_API_KEY is not configured in backend/.env")

    with _lock:
        start_idx = _active_idx % len(keys)

    last_exc: Exception | None = None
    for offset in range(len(keys)):
        idx = (start_idx + offset) % len(keys)
        client = genai.Client(
            api_key=keys[idx],
            http_options=types.HttpOptions(
                api_version="v1beta",
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )
        try:
            return fn(client)
        except Exception as exc:
            last_exc = exc
            if _is_key_failover_error(exc) and offset + 1 < len(keys):
                advance_gemini_key(idx, len(keys))
                continue
            raise

    assert last_exc is not None
    raise last_exc
