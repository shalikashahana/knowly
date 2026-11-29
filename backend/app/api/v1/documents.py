"""
/api/documents — Upload, list, and delete RAG documents.
All routes require a verified Firebase user and scope data by `user.uid`.
Upload is rate-limited to 10 requests per minute (embedding calls are expensive).
"""
from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID

from fastapi import APIRouter, File, HTTPException, Request, UploadFile, status

from app.core.db import delete_document, list_documents
from app.core.deps import CurrentUser
from app.core.limiter import limiter
from app.services.rag_ingest import (
    ALLOWED_EXTENSIONS,
    MAX_FILE_SIZE_BYTES,
    ingest_document,
)

router = APIRouter()


@router.post("", status_code=status.HTTP_201_CREATED, summary="Upload and index a document")
@limiter.limit("10/minute")
async def upload_document(
    request: Request,
    user: CurrentUser,
    file: UploadFile = File(...),
) -> dict[str, Any]:
    """
    Accepts PDF, TXT, or MD files up to 10 MB, extracts text, chunks it,
    embeds with Gemini, and stores vectors in Supabase pgvector.
    """
    file_name = file.filename or "untitled"
    ext = Path(file_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file type '{ext}'. Please upload a PDF, TXT, or MD file.",
        )

    file_bytes = await file.read()
    if len(file_bytes) == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    if len(file_bytes) > MAX_FILE_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="File is too large. Maximum allowed size is 10 MB.",
        )

    try:
        doc = ingest_document(
            user_id=user.uid,
            file_name=file_name,
            file_bytes=file_bytes,
        )
        return {"document": doc}
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to process document: {exc}",
        )


@router.get("", summary="List my documents")
async def get_my_documents(user: CurrentUser) -> dict[str, list[dict[str, Any]]]:
    """Return all documents owned by the authenticated user."""
    docs = list_documents(user.uid)
    return {"documents": docs}


@router.delete("/{document_id}", summary="Delete a document")
async def remove_document(document_id: UUID, user: CurrentUser) -> dict[str, Any]:
    """Delete a document and cascade-delete all of its chunks."""
    doc_id = str(document_id)
    deleted = delete_document(doc_id, user.uid)
    if not deleted:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Document not found.",
        )
    return {"deleted": True, "id": doc_id}
