"""
Authentication dependency for FastAPI routes.

Usage:
    from app.core.deps import get_current_user, CurrentUser

    @router.get("/protected")
    async def protected(user: CurrentUser) -> dict:
        return {"uid": user.uid, "email": user.email}
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from firebase_admin import auth as firebase_auth

from app.core.firebase import get_firebase_app

logger = logging.getLogger("knowly.auth")

# auto_error=False so we can log missing headers cleanly and always return 401
bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True, slots=True)
class FirebaseUser:
    uid:   str
    email: str | None
    name:  str | None


async def get_current_user(
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
) -> FirebaseUser:
    """
    FastAPI dependency that:
    1. Extracts `Authorization: Bearer <token>` from the request
    2. Verifies the token with Firebase Admin SDK
    3. Returns a typed FirebaseUser or raises HTTP 401 with clear server logs
    """
    if creds is None or not creds.credentials:
        logger.warning("Auth rejected: missing Authorization Bearer header")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        app = get_firebase_app()
    except Exception as exc:
        logger.error("Auth rejected: Firebase Admin initialization failed (%s: %s)", type(exc).__name__, exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Server authentication is temporarily unavailable. Firebase credentials are not configured.",
        ) from exc

    token = creds.credentials
    try:
        decoded = firebase_auth.verify_id_token(token, check_revoked=True)
    except firebase_auth.RevokedIdTokenError as exc:
        logger.warning("Auth rejected: revoked ID token (%s)", exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has been revoked. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except firebase_auth.ExpiredIdTokenError as exc:
        logger.warning("Auth rejected: expired ID token (%s)", exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except firebase_auth.InvalidIdTokenError as exc:
        # Often caused by project_id mismatch between frontend & service account, or malformed JWT
        logger.warning(
            "Auth rejected: invalid ID token for project_id=%s (%s: %s)",
            app.project_id,
            type(exc).__name__,
            exc,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except Exception as exc:
        logger.error(
            "Auth rejected: unexpected verification error for project_id=%s (%s: %s)",
            app.project_id,
            type(exc).__name__,
            exc,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    return FirebaseUser(
        uid=decoded["uid"],
        email=decoded.get("email"),
        name=decoded.get("name"),
    )


# Convenient type alias for route signatures
CurrentUser = Annotated[FirebaseUser, Depends(get_current_user)]
