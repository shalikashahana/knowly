"""
Firebase Admin SDK initialisation — singleton pattern.

Credential loading priority:
  1. FIREBASE_SERVICE_ACCOUNT_JSON env var (full JSON string; also checks FIREBASE_SERVICE_ACCOUNT)
  2. FIREBASE_SERVICE_ACCOUNT_PATH pointing to a JSON file
     (on Render, Secret Files live at /etc/secrets/firebase-service-account.json)
  3. Local default ./firebase-service-account.json (development only)

Never logs or prints secret values.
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
_firebase_error: str | None = None
_BACKEND_DIR = Path(__file__).resolve().parents[2]
_RENDER_SECRET_PATH = Path("/etc/secrets/firebase-service-account.json")


def _is_production() -> bool:
    return bool(
        os.getenv("RENDER")
        or os.getenv("ENVIRONMENT", "").strip().lower() == "production"
        or os.getenv("ENV", "").strip().lower() == "production"
    )


def _resolve_file_path(raw_path: str) -> Path | None:
    cleaned = raw_path.strip()
    if not cleaned:
        return None
    candidate = Path(cleaned)
    if candidate.is_file():
        return candidate
    backend_relative = (_BACKEND_DIR / cleaned).resolve()
    if backend_relative.is_file():
        return backend_relative
    return candidate


def _validate_service_account_dict(data: object, source_label: str) -> dict:
    if not isinstance(data, dict):
        raise RuntimeError(f"Firebase credentials from {source_label} must be a JSON object.")

    project_id = (data.get("project_id") or "").strip()
    if not project_id or not data.get("private_key") or not data.get("client_email"):
        raise RuntimeError(
            f"Firebase credentials from {source_label} are missing required fields (project_id, private_key, client_email)."
        )

    expected_project = (os.getenv("FIREBASE_PROJECT_ID") or "").strip()
    if expected_project and project_id != expected_project:
        raise RuntimeError(
            f"Firebase service account project_id '{project_id}' does not match FIREBASE_PROJECT_ID '{expected_project}'."
        )
    return data


def _load_credential() -> tuple[credentials.Base, str, str]:
    """Return (credential, source_description, project_id)."""
    # (a) FIREBASE_SERVICE_ACCOUNT_JSON env var (full JSON text)
    raw_json = (
        os.getenv("FIREBASE_SERVICE_ACCOUNT_JSON")
        or os.getenv("FIREBASE_SERVICE_ACCOUNT")
        or ""
    ).strip()
    if raw_json:
        try:
            parsed = json.loads(raw_json)
        except json.JSONDecodeError as exc:
            raise RuntimeError(f"Invalid JSON in FIREBASE_SERVICE_ACCOUNT_JSON ({exc.msg}).") from exc
        sa_dict = _validate_service_account_dict(parsed, "FIREBASE_SERVICE_ACCOUNT_JSON")
        return credentials.Certificate(sa_dict), "env:FIREBASE_SERVICE_ACCOUNT_JSON", sa_dict["project_id"]

    # (b) FIREBASE_SERVICE_ACCOUNT_PATH (or Render default /etc/secrets/firebase-service-account.json)
    env_path = (os.getenv("FIREBASE_SERVICE_ACCOUNT_PATH") or "").strip()
    if env_path:
        sa_path = _resolve_file_path(env_path)
        if sa_path and sa_path.is_file():
            try:
                parsed = json.loads(sa_path.read_text(encoding="utf-8"))
            except json.JSONDecodeError as exc:
                raise RuntimeError(f"Invalid JSON in '{sa_path}' ({exc.msg}).") from exc
            sa_dict = _validate_service_account_dict(parsed, f"file:{sa_path}")
            return credentials.Certificate(sa_dict), f"file:{sa_path}", sa_dict["project_id"]
        if not _RENDER_SECRET_PATH.is_file():
            raise RuntimeError(f"Firebase service account file not found at '{sa_path}'.")

    if _RENDER_SECRET_PATH.is_file():
        try:
            parsed = json.loads(_RENDER_SECRET_PATH.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            raise RuntimeError(f"Invalid JSON in '{_RENDER_SECRET_PATH}' ({exc.msg}).") from exc
        sa_dict = _validate_service_account_dict(parsed, f"file:{_RENDER_SECRET_PATH}")
        return credentials.Certificate(sa_dict), f"file:{_RENDER_SECRET_PATH}", sa_dict["project_id"]

    # (c) Local default only in development
    if not _is_production():
        local_default = _resolve_file_path(settings.firebase_service_account_path or "./firebase-service-account.json")
        if local_default and local_default.is_file():
            try:
                parsed = json.loads(local_default.read_text(encoding="utf-8"))
            except json.JSONDecodeError as exc:
                raise RuntimeError(f"Invalid JSON in '{local_default}' ({exc.msg}).") from exc
            sa_dict = _validate_service_account_dict(parsed, f"local:{local_default}")
            return credentials.Certificate(sa_dict), f"local:{local_default}", sa_dict["project_id"]

    raise RuntimeError(
        "Firebase credentials missing: set FIREBASE_SERVICE_ACCOUNT_JSON or mount /etc/secrets/firebase-service-account.json (FIREBASE_SERVICE_ACCOUNT_PATH)."
    )


def get_firebase_app() -> firebase_admin.App:
    """Return the singleton Firebase Admin app, initialising on first call."""
    global _firebase_app, _firebase_error

    if _firebase_app is not None:
        return _firebase_app

    if firebase_admin._apps:
        _firebase_app = firebase_admin.get_app()
        _firebase_error = None
        return _firebase_app

    try:
        cred, source, project_id = _load_credential()
        _firebase_app = firebase_admin.initialize_app(cred)
        _firebase_error = None
        logger.info("Firebase Admin initialized via %s (project_id=%s)", source, project_id)
        return _firebase_app
    except Exception as exc:
        _firebase_error = str(exc)
        logger.error("Firebase Admin initialization failed: %s", _firebase_error)
        raise RuntimeError(_firebase_error) from exc


def init_firebase_at_startup() -> bool:
    """Attempt Firebase Admin initialization at app startup without crashing the server."""
    try:
        get_firebase_app()
        return True
    except Exception:
        return False


def is_firebase_configured() -> bool:
    """Return True if Firebase Admin is initialized (tries once if not yet attempted)."""
    if _firebase_app is not None or firebase_admin._apps:
        return True
    if _firebase_error is not None:
        return False
    return init_firebase_at_startup()
