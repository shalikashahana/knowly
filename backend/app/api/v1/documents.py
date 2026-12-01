"""
/api/documents — Upload, list, and delete RAG documents.
All routes require a verified Firebase user and scope data by `user.uid`.
Upload is rate-limited to 10 requests per minute (embedding calls are expensive).
"""
from __future__ import annotations

from pathlib import Path
from typing import Any
from uuid import UUID

from fastapi import APIRouter, BackgroundTasks, File, HTTPException, Request, UploadFile, status

from app.core.db import create_document, delete_document, list_documents
from app.core.deps import CurrentUser
from app.core.limiter import limiter
from app.services.rag_ingest import (
    ALLOWED_EXTENSIONS,
    MAX_FILE_SIZE_BYTES,
    process_document_background,
)

router = APIRouter()


def _run_background_ingest(
    *,
    doc_id: str,
    user_id: str,
    file_name: str,
    file_bytes: bytes,
) -> None:
    try:
        process_document_background(
            doc_id=doc_id,
            user_id=user_id,
            file_name=file_name,
            file_bytes=file_bytes,
        )
    except Exception:
        # Error already persisted on the document row as status='failed' + error_message
        pass


@router.post("", status_code=status.HTTP_202_ACCEPTED, summary="Upload and index a document")
@limiter.limit("10/minute")
async def upload_document(
    request: Request,
    background_tasks: BackgroundTasks,
    user: CurrentUser,
    file: UploadFile = File(...),
) -> dict[str, Any]:
    """
    Accepts PDF, TXT, or MD files up to 10 MB, creates a 'processing' document
    record immediately, and runs Extract -> Chunk -> Embed -> Store in the
    background so large files never hit a request timeout.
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

    clean_title = Path(file_name).stem
    doc = create_document(
        user_id=user.uid,
        title=clean_title,
        file_name=file_name,
        status="processing",
    )

    background_tasks.add_task(
        _run_background_ingest,
        doc_id=doc["id"],
        user_id=user.uid,
        file_name=file_name,
        file_bytes=file_bytes,
    )
    return {"document": doc}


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
