"""
Firebase Admin SDK initialisation — singleton pattern.
Call `get_firebase_app()` to obtain the app; it is initialised once on first call.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path

import firebase_admin
from firebase_admin import credentials

from app.core.config import settings

logger = logging.getLogger("knowly.auth")

_firebase_app: firebase_admin.App | None = None
_BACKEND_DIR = Path(__file__).resolve().parents[2]


def _resolve_sa_path(raw_path: str) -> Path | None:
    cleaned = raw_path.strip()
    if not cleaned:
        return None
    candidate = Path(cleaned)
    if candidate.is_file():
        return candidate
    # Also resolve relative to backend/ so uvicorn works regardless of CWD
    backend_relative = (_BACKEND_DIR / cleaned).resolve()
    if backend_relative.is_file():
        return backend_relative
    return candidate


def get_firebase_app() -> firebase_admin.App:
    """
    Returns the initialised Firebase Admin app.

    Strategy (in priority order):
    1. FIREBASE_SERVICE_ACCOUNT_PATH points to an existing JSON file → use that file
    2. FIREBASE_SERVICE_ACCOUNT env var contains the JSON blob      → parse it
    3. Otherwise fail loudly with a clear message (unless running on GCP with ADC)
    """
    global _firebase_app

    if _firebase_app is not None:
        return _firebase_app

    if firebase_admin._apps:
        _firebase_app = firebase_admin.get_app()
        return _firebase_app

    sa_path = _resolve_sa_path(settings.firebase_service_account_path)
    sa_blob = os.environ.get("FIREBASE_SERVICE_ACCOUNT", "").strip()

    if sa_path and sa_path.is_file():
        cred = credentials.Certificate(str(sa_path))
        logger.info("Initializing Firebase Admin from service account file: %s", sa_path)
    elif sa_blob:
        try:
            sa_dict = json.loads(sa_blob)
        except json.JSONDecodeError as exc:
            logger.error("FIREBASE_SERVICE_ACCOUNT env var is not valid JSON: %s", exc)
            raise RuntimeError("FIREBASE_SERVICE_ACCOUNT env var is not valid JSON.") from exc
        cred = credentials.Certificate(sa_dict)
        logger.info("Initializing Firebase Admin from FIREBASE_SERVICE_ACCOUNT env var")
    elif sa_path is not None:
        logger.error(
            "Firebase service account file not found at '%s' (resolved from FIREBASE_SERVICE_ACCOUNT_PATH='%s').",
            sa_path,
            settings.firebase_service_account_path,
        )
        raise RuntimeError(
            f"Firebase service account file not found at '{sa_path}'. "
            "Download it from Firebase Console -> Project Settings -> Service accounts "
            "and save it at that path (or set FIREBASE_SERVICE_ACCOUNT)."
        )
    else:
        cred = credentials.ApplicationDefault()
        logger.info("Initializing Firebase Admin with Application Default Credentials")

    _firebase_app = firebase_admin.initialize_app(cred)
    logger.info("Firebase Admin ready (project_id=%s)", _firebase_app.project_id)
    return _firebase_app
