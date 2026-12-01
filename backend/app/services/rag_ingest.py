"""
RAG Ingestion Pipeline: Extract -> Chunk -> Embed -> Store.

Each step is broken into a focused function with plain-English comments
explaining what happens and why.
"""
from __future__ import annotations

import io
import logging
import random
import re
import time
from pathlib import Path
from typing import Any

from google import genai
from google.genai import types
from pypdf import PdfReader

from app.core.config import settings
from app.core.gemini_pool import run_with_gemini_rotation
from app.core.db import (
    create_document,
    insert_chunks,
    update_document_status,
)

logger = logging.getLogger(__name__)

# ── Constants ─────────────────────────────────────────────────────────────────
MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB
ALLOWED_EXTENSIONS = {".pdf", ".txt", ".md"}

CHUNK_SIZE = 800
CHUNK_OVERLAP = 100
EMBED_BATCH_SIZE = 32
EMBED_DIMENSIONS = 768
MAX_RETRIES = 4


# ── Step 1: Extract ───────────────────────────────────────────────────────────

def extract_text(file_bytes: bytes, file_name: str) -> str:
    """
    RAG Step 1 (Extract):
    Read raw bytes from an uploaded PDF, TXT, or MD file and return clean plain text.
    Raises ValueError if the file has no extractable text.
    """
    ext = Path(file_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ValueError(
            f"Unsupported file type '{ext}'. Allowed types: PDF, TXT, MD."
        )

    if ext == ".pdf":
        reader = PdfReader(io.BytesIO(file_bytes))
        pages_text: list[str] = []
        for page in reader.pages:
            page_str = (page.extract_text() or "").strip()
            if page_str:
                pages_text.append(page_str)
        text = "\n\n".join(pages_text).strip()
        if not text:
            raise ValueError(
                "This PDF contains no extractable text (it may be a scanned image). "
                "Please upload a text-based PDF, TXT, or MD file."
            )
        return text

    # .txt or .md
    try:
        text = file_bytes.decode("utf-8")
    except UnicodeDecodeError:
        text = file_bytes.decode("latin-1")

    text = text.strip()
    if not text:
        raise ValueError("The uploaded file is empty.")
    return text


# ── Step 2: Chunk ─────────────────────────────────────────────────────────────

def chunk_text(
    text: str,
    chunk_size: int = CHUNK_SIZE,
    overlap: int = CHUNK_OVERLAP,
) -> list[str]:
    """
    RAG Step 2 (Chunk):
    Split a long document into overlapping pieces (~800 chars, 100-char overlap).

    Why we do this:
      1. Embedding models work best on focused passages rather than entire books.
      2. Splitting on paragraph/sentence boundaries keeps complete thoughts intact.
      3. Overlap ensures a sentence split across a boundary still appears in full
         in at least one chunk, preventing lost context during retrieval.
    """
    # Collapse excessive blank lines while keeping paragraph breaks (\n\n)
    cleaned = re.sub(r"\n{3,}", "\n\n", text.strip())
    if not cleaned:
        return []
    if len(cleaned) <= chunk_size:
        return [cleaned]

    chunks: list[str] = []
    start = 0
    text_len = len(cleaned)

    while start < text_len:
        end = min(start + chunk_size, text_len)

        # If we're not at the very end, try to snap `end` backward to a natural break
        if end < text_len:
            window = cleaned[start:end]
            # Prefer paragraph break -> newline -> sentence end -> space
            split_pos = -1
            for sep in ("\n\n", "\n", ". ", "! ", "? ", " "):
                idx = window.rfind(sep)
                # Only accept a break in the second half so chunks stay reasonably sized
                if idx >= chunk_size // 2:
                    split_pos = idx + len(sep)
                    break

            if split_pos != -1:
                end = start + split_pos

        piece = cleaned[start:end].strip()
        if piece:
            chunks.append(piece)

        if end >= text_len:
            break

        # Step back by `overlap` characters for the next chunk, advancing at least 1 char
        next_start = max(start + 1, end - overlap)
        start = next_start

    return chunks


# ── Step 3: Embed ─────────────────────────────────────────────────────────────

def _get_genai_client() -> genai.Client:
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in backend/.env")
    return genai.Client(api_key=settings.gemini_api_key)


def _embed_batch_with_retry(
    texts: list[str],
) -> list[list[float]]:
    """Call Gemini embeddings for one batch, rotating keys and backing off on rate limits."""
    delay = 1.0
    for attempt in range(1, MAX_RETRIES + 1):
        try:
            result = run_with_gemini_rotation(
                lambda client: client.models.embed_content(
                    model=settings.gemini_embed_model,
                    contents=texts,
                    config=types.EmbedContentConfig(
                        output_dimensionality=EMBED_DIMENSIONS,
                        task_type="RETRIEVAL_DOCUMENT",
                    ),
                )
            )
            return [list(emb.values) for emb in result.embeddings]
        except Exception as exc:
            msg = str(exc).lower()
            is_retryable = any(
                token in msg for token in ("429", "503", "rate", "quota", "resource_exhausted", "unavailable")
            )
            if not is_retryable or attempt == MAX_RETRIES:
                raise
            sleep_for = delay + random.uniform(0, 0.5)
            logger.warning(
                "Gemini embed rate-limited (attempt %d/%d); retrying in %.1fs: %s",
                attempt,
                MAX_RETRIES,
                sleep_for,
                exc,
            )
            time.sleep(sleep_for)
            delay *= 2

    return []


def embed_texts(texts: list[str]) -> list[list[float]]:
    """
    RAG Step 3 (Embed):
    Convert each text chunk into a 768-dimensional vector using Gemini embeddings
    in batches so we respect API rate limits.
    """
    if not texts:
        return []

    all_embeddings: list[list[float]] = []

    for i in range(0, len(texts), EMBED_BATCH_SIZE):
        batch = texts[i : i + EMBED_BATCH_SIZE]
        batch_vectors = _embed_batch_with_retry(batch)
        all_embeddings.extend(batch_vectors)

    return all_embeddings


# ── Step 4: Store (Orchestrator) ──────────────────────────────────────────────

def _friendly_ingest_error(exc: Exception) -> str:
    """Convert raw ingestion exceptions into a concise, user-friendly reason."""
    raw = str(exc) or type(exc).__name__
    low = raw.lower()
    if any(t in low for t in ("429", "resource_exhausted", "quota", "perday", "freetier")):
        return "Gemini quota exceeded. Please wait a moment or check your API key."
    if any(t in low for t in ("api_key_invalid", "401", "403", "permission_denied")):
        return "Gemini API key is invalid or unauthorized."
    if "no extractable text" in low or "scanned image" in low:
        return "PDF has no extractable text (it may be a scanned image)."
    if "too large" in low:
        return "File is too large. Maximum allowed size is 10 MB."
    if "empty" in low:
        return "The uploaded file is empty."
    if "404" in low and "model" in low:
        return f"Gemini model '{settings.gemini_embed_model}' was not found."
    return raw[:300]


def generate_document_summary(chunks: list[str], title: str) -> str | None:
    """
    Best-effort concise 2-sentence summary generated from the first few chunks.
    Never raises — returns None if Gemini is unavailable or rate-limited.
    """
    if not chunks:
        return None
    excerpt = "\n\n".join(chunks[:4])[:6000]
    prompt = (
        f"Summarize the document titled '{title}' in 1-2 clear, concise sentences "
        "based strictly on these excerpts:\n\n"
        f"{excerpt}"
    )
    candidate_models = [settings.gemini_chat_model, "gemini-2.5-flash", "gemini-2.0-flash"]
    seen: list[str] = []
    for model_name in candidate_models:
        if not model_name or model_name in seen:
            continue
        seen.append(model_name)
        try:
            resp = run_with_gemini_rotation(
                lambda client: client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        temperature=0.2,
                        max_output_tokens=140,
                    ),
                )
            )
            summary = (resp.text or "").strip()
            if summary:
                return summary[:500]
        except Exception as exc:
            logger.warning("Summary generation skipped on %s: %s", model_name, exc)
    return None


def process_document_background(
    *,
    doc_id: str,
    user_id: str,
    file_name: str,
    file_bytes: bytes,
    title: str | None = None,
) -> dict[str, Any]:
    """
    Run Extract -> Chunk -> Embed -> Store for an already-created document row.
    Updates status to 'ready' (and best-effort generates a short summary) or
    'failed' with a friendly `error_message`.
    """
    clean_title = title or Path(file_name).stem
    try:
        # 1. Extract text
        text = extract_text(file_bytes, file_name)

        # 2. Chunk text
        chunks = chunk_text(text)
        if not chunks:
            raise ValueError("No text chunks could be produced from this file.")

        # 3. Embed chunks
        vectors = embed_texts(chunks)

        # 4. Store chunks in Supabase (insert in batches of 100 rows)
        rows = [
            {
                "document_id": doc_id,
                "user_id": user_id,
                "content": content,
                "chunk_index": idx,
                "embedding": vec,
            }
            for idx, (content, vec) in enumerate(zip(chunks, vectors))
        ]
        for i in range(0, len(rows), 100):
            insert_chunks(rows[i : i + 100])

        # Mark document ready with final chunk_count
        updated = update_document_status(
            document_id=doc_id,
            user_id=user_id,
            status="ready",
            chunk_count=len(chunks),
        )

        # 5. Best-effort short summary (non-blocking for ready status)
        summary = generate_document_summary(chunks, clean_title)
        if summary:
            updated_with_summary = update_document_status(
                document_id=doc_id,
                user_id=user_id,
                status="ready",
                summary=summary,
            )
            if updated_with_summary:
                updated = updated_with_summary

        return updated or {"id": doc_id, "status": "ready", "chunk_count": len(chunks)}

    except Exception as exc:
        friendly = _friendly_ingest_error(exc)
        logger.warning("Document %s failed processing: %s", doc_id, friendly)
        try:
            update_document_status(
                document_id=doc_id,
                user_id=user_id,
                status="failed",
                error_message=friendly,
            )
        except Exception:
            logger.exception("Failed to update document %s status to 'failed'", doc_id)
        raise


def ingest_document(
    *,
    user_id: str,
    file_name: str,
    file_bytes: bytes,
    title: str | None = None,
) -> dict[str, Any]:
    """
    RAG Step 4 (Store):
    Run the full Extract -> Chunk -> Embed -> Store pipeline for an uploaded file.
    Creates a `documents` row first with status='processing', then saves all
    chunk vectors to Supabase and marks the document 'ready' (or 'failed' on error).
    """
    clean_title = title or Path(file_name).stem

    # Create document record first so we have a document_id for chunks
    doc = create_document(
        user_id=user_id,
        title=clean_title,
        file_name=file_name,
        status="processing",
    )
    doc_id = doc["id"]

    return process_document_background(
        doc_id=doc_id,
        user_id=user_id,
        file_name=file_name,
        file_bytes=file_bytes,
        title=clean_title,
    )
