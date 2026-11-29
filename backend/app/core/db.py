"""
Supabase database client and typed query helpers.

SECURITY:
  - Uses the Supabase service_role key (backend-only, never exposed to browser).
  - Row Level Security is enabled on all tables with no public policies.
  - Every helper function requires and filters by `user_id` (the verified Firebase uid).
"""
from __future__ import annotations

from typing import Any

from supabase import Client, create_client

from app.core.config import settings

_client: Client | None = None


def _normalize_supabase_url(raw_url: str) -> str:
    """Strip trailing /rest/v1 or slashes if the user pasted the REST endpoint."""
    url = raw_url.strip().rstrip("/")
    if url.endswith("/rest/v1"):
        url = url[: -len("/rest/v1")]
    return url


def get_supabase() -> Client:
    """Return a singleton Supabase client configured from environment settings."""
    global _client
    if _client is not None:
        return _client

    url = _normalize_supabase_url(settings.supabase_url)
    key = settings.supabase_service_role_key.strip()

    if not url or not key:
        raise RuntimeError(
            "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in backend/.env"
        )

    _client = create_client(url, key)
    return _client


# ── Documents ─────────────────────────────────────────────────────────────────

def create_document(
    user_id: str,
    title: str | None = None,
    file_name: str | None = None,
    status: str = "processing",
) -> dict[str, Any]:
    """Insert a new document record owned by `user_id`."""
    sb = get_supabase()
    res = (
        sb.table("documents")
        .insert(
            {
                "user_id": user_id,
                "title": title,
                "file_name": file_name,
                "status": status,
            }
        )
        .execute()
    )
    return res.data[0]


def get_document(document_id: str, user_id: str) -> dict[str, Any] | None:
    """Fetch a single document if owned by `user_id`."""
    sb = get_supabase()
    res = (
        sb.table("documents")
        .select("*")
        .eq("id", document_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    return res.data[0] if res.data else None


def list_documents(user_id: str) -> list[dict[str, Any]]:
    """List all documents for `user_id`, newest first."""
    sb = get_supabase()
    res = (
        sb.table("documents")
        .select("*")
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .execute()
    )
    return res.data or []


def update_document_status(
    document_id: str,
    user_id: str,
    status: str,
    chunk_count: int | None = None,
) -> dict[str, Any] | None:
    """Update a document's processing status and optional chunk count."""
    sb = get_supabase()
    payload: dict[str, Any] = {"status": status}
    if chunk_count is not None:
        payload["chunk_count"] = chunk_count

    res = (
        sb.table("documents")
        .update(payload)
        .eq("id", document_id)
        .eq("user_id", user_id)
        .execute()
    )
    return res.data[0] if res.data else None


def delete_document(document_id: str, user_id: str) -> bool:
    """Delete a document (cascades to its chunks) if owned by `user_id`."""
    sb = get_supabase()
    res = (
        sb.table("documents")
        .delete()
        .eq("id", document_id)
        .eq("user_id", user_id)
        .execute()
    )
    return bool(res.data)


# ── Chunks ────────────────────────────────────────────────────────────────────

def insert_chunks(chunks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """
    Bulk-insert document chunks with embeddings.
    Each item must include: document_id, user_id, content, chunk_index, embedding.
    """
    if not chunks:
        return []
    sb = get_supabase()
    res = sb.table("chunks").insert(chunks).execute()
    return res.data or []


def match_chunks(
    query_embedding: list[float],
    user_id: str,
    match_count: int = 5,
) -> list[dict[str, Any]]:
    """Run pgvector cosine similarity search scoped to `user_id`."""
    sb = get_supabase()
    res = sb.rpc(
        "match_chunks",
        {
            "query_embedding": query_embedding,
            "match_count": match_count,
            "p_user_id": user_id,
        },
    ).execute()
    return res.data or []


def delete_chunks_by_document(document_id: str, user_id: str) -> bool:
    """Delete all chunks belonging to `document_id` and `user_id`."""
    sb = get_supabase()
    res = (
        sb.table("chunks")
        .delete()
        .eq("document_id", document_id)
        .eq("user_id", user_id)
        .execute()
    )
    return bool(res.data)


# ── Conversations ─────────────────────────────────────────────────────────────

def create_conversation(
    user_id: str,
    title: str = "New chat",
) -> dict[str, Any]:
    """Create a new conversation for `user_id`."""
    sb = get_supabase()
    res = (
        sb.table("conversations")
        .insert({"user_id": user_id, "title": title})
        .execute()
    )
    return res.data[0]


def get_conversation(conversation_id: str, user_id: str) -> dict[str, Any] | None:
    """Fetch a single conversation if owned by `user_id`."""
    sb = get_supabase()
    res = (
        sb.table("conversations")
        .select("*")
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .limit(1)
        .execute()
    )
    return res.data[0] if res.data else None


def list_conversations(user_id: str) -> list[dict[str, Any]]:
    """List conversations for `user_id`, most recently updated first."""
    sb = get_supabase()
    res = (
        sb.table("conversations")
        .select("*")
        .eq("user_id", user_id)
        .order("updated_at", desc=True)
        .execute()
    )
    return res.data or []


def update_conversation_title(
    conversation_id: str,
    user_id: str,
    title: str,
) -> dict[str, Any] | None:
    """Rename a conversation owned by `user_id`."""
    sb = get_supabase()
    res = (
        sb.table("conversations")
        .update({"title": title, "updated_at": "now()"})
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .execute()
    )
    return res.data[0] if res.data else None


def delete_conversation(conversation_id: str, user_id: str) -> bool:
    """Delete a conversation (cascades to messages) if owned by `user_id`."""
    sb = get_supabase()
    res = (
        sb.table("conversations")
        .delete()
        .eq("id", conversation_id)
        .eq("user_id", user_id)
        .execute()
    )
    return bool(res.data)


# ── Messages ──────────────────────────────────────────────────────────────────

def create_message(
    conversation_id: str,
    user_id: str,
    role: str,
    content: str,
    sources: list[dict[str, Any]] | None = None,
    videos: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Append a message ('user' or 'assistant') to a conversation."""
    sb = get_supabase()
    res = (
        sb.table("messages")
        .insert(
            {
                "conversation_id": conversation_id,
                "user_id": user_id,
                "role": role,
                "content": content,
                "sources": sources or [],
                "videos": videos or [],
            }
        )
        .execute()
    )
    # Bump conversation updated_at
    sb.table("conversations").update({"updated_at": "now()"}).eq(
        "id", conversation_id
    ).eq("user_id", user_id).execute()
    return res.data[0]


def list_messages(conversation_id: str, user_id: str) -> list[dict[str, Any]]:
    """List all messages in a conversation ordered chronologically."""
    sb = get_supabase()
    res = (
        sb.table("messages")
        .select("*")
        .eq("conversation_id", conversation_id)
        .eq("user_id", user_id)
        .order("created_at", desc=False)
        .execute()
    )
    return res.data or []


def get_recent_messages(
    conversation_id: str,
    user_id: str,
    limit: int = 10,
) -> list[dict[str, Any]]:
    """Fetch the most recent `limit` messages in chronological order."""
    sb = get_supabase()
    res = (
        sb.table("messages")
        .select("*")
        .eq("conversation_id", conversation_id)
        .eq("user_id", user_id)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
    )
    rows = res.data or []
    rows.reverse()
    return rows


def get_documents_by_ids(
    document_ids: list[str],
    user_id: str,
) -> dict[str, dict[str, Any]]:
    """Batch-fetch document metadata keyed by document id for `user_id`."""
    if not document_ids:
        return {}
    sb = get_supabase()
    res = (
        sb.table("documents")
        .select("id, title, file_name")
        .in_("id", list(set(document_ids)))
        .eq("user_id", user_id)
        .execute()
    )
    return {row["id"]: row for row in (res.data or [])}
