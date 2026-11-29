"""
RAG Chat Service: Embed Query -> Match Chunks -> Build Prompt -> Stream Gemini -> Save Messages.
"""
from __future__ import annotations

import json
import logging
from collections.abc import Generator
from typing import Any

from google import genai
from google.genai import types

from app.core.config import settings
from app.core.db import (
    create_message,
    get_documents_by_ids,
    get_recent_messages,
    match_chunks,
)
from app.services.youtube import search_tutorials

logger = logging.getLogger(__name__)

# ── RAG Chat Constants ────────────────────────────────────────────────────────
SIMILARITY_THRESHOLD = 0.55
TOP_K_CHUNKS = 5
HISTORY_LIMIT = 10
EMBED_DIMENSIONS = 768
FALLBACK_CHAT_MODELS = ("gemini-2.5-flash",)


def _candidate_chat_models() -> list[str]:
    """Return primary configured model followed by unique fallback models."""
    models = [settings.gemini_chat_model]
    for fallback in FALLBACK_CHAT_MODELS:
        if fallback and fallback not in models:
            models.append(fallback)
    return models

INTENT_SYSTEM_INSTRUCTION = """You classify whether a user message should trigger a YouTube tutorial search.
Return ONLY valid JSON matching: {"should_search": boolean, "query": string | null}.

Rules:
- Set should_search=true if the user wants to learn a topic, asks "how to...", "explain...", "tutorial on...", "learn...", or explicitly asks for videos.
- When should_search=true, set query to a short, precise YouTube search string (add "tutorial" or "for beginners" when helpful).
- Set should_search=false and query=null for casual chat ("hi", "hello", "thanks", "ok") or questions purely about a private personal document that is not a general learning topic.
"""

SYSTEM_INSTRUCTION = """You are Knowly, a calm, accurate, and helpful AI assistant.

Rules for answering:
1. If relevant excerpts from the user's uploaded documents are provided in <context>, use them as your primary source and cite them inline using [1], [2], etc. matching the numbered sources.
2. If <context> is empty OR does not contain the answer to the user's question, answer from your general knowledge AND clearly state in your response that this answer comes from general knowledge rather than the user's uploaded documents.
3. Never invent, guess, or fabricate source numbers or document names.
4. Format your response in clean, well-structured Markdown (headings, bullet lists, and fenced code blocks with language tags when showing code).
"""


def _get_genai_client() -> genai.Client:
    if not settings.gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in backend/.env")
    # v1beta is required for system_instruction on Gemini 2.5 models
    return genai.Client(
        api_key=settings.gemini_api_key,
        http_options=types.HttpOptions(api_version="v1beta"),
    )


def detect_learning_intent(question: str) -> str | None:
    """
    Ask Gemini (cheap JSON-only call) if the user wants to learn something
    or explicitly asked for videos. Returns a concise YouTube search query or None.
    """
    client = _get_genai_client()
    for model_name in _candidate_chat_models():
        try:
            resp = client.models.generate_content(
                model=model_name,
                contents=question,
                config=types.GenerateContentConfig(
                    system_instruction=INTENT_SYSTEM_INSTRUCTION,
                    response_mime_type="application/json",
                    temperature=0.0,
                    max_output_tokens=120,
                ),
            )
            raw = (resp.text or "").strip()
            data = json.loads(raw)
            if data.get("should_search") and data.get("query"):
                return str(data["query"]).strip()
            return None
        except Exception as exc:
            logger.warning("Intent detection failed on %s: %s", model_name, exc)
    return None


def embed_query(question: str) -> list[float]:
    """Embed the user's question with Gemini (768 dims, RETRIEVAL_QUERY)."""
    client = _get_genai_client()
    result = client.models.embed_content(
        model=settings.gemini_embed_model,
        contents=question,
        config=types.EmbedContentConfig(
            output_dimensionality=EMBED_DIMENSIONS,
            task_type="RETRIEVAL_QUERY",
        ),
    )
    return list(result.embeddings[0].values)


def retrieve_context(question: str, user_id: str) -> list[dict[str, Any]]:
    """
    Find top-K matching chunks for `user_id` above SIMILARITY_THRESHOLD.
    Returns numbered source dicts ready for prompting and UI display.
    """
    query_vec = embed_query(question)
    raw_matches = match_chunks(
        query_embedding=query_vec,
        user_id=user_id,
        match_count=TOP_K_CHUNKS,
    )

    filtered = [
        m for m in raw_matches
        if (m.get("similarity") or 0.0) >= SIMILARITY_THRESHOLD
    ]
    if not filtered:
        return []

    doc_ids = [m["document_id"] for m in filtered if m.get("document_id")]
    docs_map = get_documents_by_ids(doc_ids, user_id)

    sources: list[dict[str, Any]] = []
    for idx, m in enumerate(filtered, start=1):
        doc_meta = docs_map.get(m.get("document_id"), {})
        doc_title = (
            doc_meta.get("file_name")
            or doc_meta.get("title")
            or "Document"
        )
        sources.append(
            {
                "number": idx,
                "chunk_id": m.get("id"),
                "document_id": m.get("document_id"),
                "title": doc_title,
                "content": m.get("content", ""),
                "similarity": round(float(m.get("similarity", 0.0)), 4),
            }
        )
    return sources


def _build_contents(
    history: list[dict[str, Any]],
    sources: list[dict[str, Any]],
    question: str,
) -> list[types.Content]:
    """Convert recent DB messages + current RAG context/question into Gemini Contents."""
    contents: list[types.Content] = []

    for msg in history:
        role = "model" if msg.get("role") == "assistant" else "user"
        text = msg.get("content") or ""
        if text:
            contents.append(
                types.Content(
                    role=role,
                    parts=[types.Part.from_text(text=text)],
                )
            )

    if sources:
        ctx_blocks = "\n\n".join(
            f"[{s['number']}] ({s['title']}):\n{s['content']}"
            for s in sources
        )
        current_prompt = (
            f"<context>\n{ctx_blocks}\n</context>\n\n"
            f"User question: {question}"
        )
    else:
        current_prompt = (
            "<context>\n(No matching excerpts found in the user's documents.)\n</context>\n\n"
            f"User question: {question}"
        )

    contents.append(
        types.Content(
            role="user",
            parts=[types.Part.from_text(text=current_prompt)],
        )
    )
    return contents


def _sse_event(event: str, data: dict[str, Any]) -> str:
    """Format a Server-Sent Event frame."""
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def stream_rag_chat(
    *,
    user_id: str,
    conversation_id: str,
    conversation_title: str,
    question: str,
) -> Generator[str, None, None]:
    """
    Stream the RAG chat response as SSE frames:
      - meta  : { conversation_id, title }
      - token : { text }
      - done  : { conversation_id, sources }
      - error : { message }
    """
    yield _sse_event(
        "meta",
        {"conversation_id": conversation_id, "title": conversation_title},
    )

    try:
        # 1. Detect if we should recommend YouTube tutorials
        youtube_query = detect_learning_intent(question)

        # 2. Retrieve relevant document chunks (above SIMILARITY_THRESHOLD)
        sources = retrieve_context(question, user_id)

        # 3. Load last 10 messages of this conversation for memory
        history = get_recent_messages(conversation_id, user_id, limit=HISTORY_LIMIT)

        # 4. Save user message immediately so history stays consistent
        create_message(
            conversation_id=conversation_id,
            user_id=user_id,
            role="user",
            content=question,
        )

        # 5. Build prompt & stream from Gemini (with automatic model fallback on 503/429)
        contents = _build_contents(history, sources, question)
        client = _get_genai_client()

        full_reply_parts: list[str] = []
        last_stream_exc: Exception | None = None
        for model_name in _candidate_chat_models():
            try:
                stream = client.models.generate_content_stream(
                    model=model_name,
                    contents=contents,
                    config=types.GenerateContentConfig(
                        system_instruction=SYSTEM_INSTRUCTION,
                        temperature=0.3,
                    ),
                )
                for chunk in stream:
                    text = getattr(chunk, "text", None)
                    if text:
                        full_reply_parts.append(text)
                        yield _sse_event("token", {"text": text})
                last_stream_exc = None
                break
            except Exception as exc:
                last_stream_exc = exc
                if full_reply_parts:
                    # Partial response already streamed to user; don't restart mid-answer
                    raise
                logger.warning("Chat stream failed on %s (%s), trying fallback", model_name, exc)

        if last_stream_exc is not None:
            raise last_stream_exc

        full_reply = "".join(full_reply_parts).strip()

        # 6. Fetch YouTube tutorials after text finishes streaming
        videos: list[dict[str, Any]] = []
        if youtube_query:
            yield _sse_event("videos_loading", {"loading": True})
            videos = search_tutorials(youtube_query, max_results=3)
            yield _sse_event("videos", {"videos": videos})

        # 7. Save assistant message with sources and videos
        if full_reply:
            create_message(
                conversation_id=conversation_id,
                user_id=user_id,
                role="assistant",
                content=full_reply,
                sources=sources,
                videos=videos,
            )

        yield _sse_event(
            "done",
            {
                "conversation_id": conversation_id,
                "sources": sources,
                "videos": videos,
            },
        )

    except Exception as exc:
        logger.exception("Error during RAG chat stream")
        err_text = str(exc) or "Failed to generate response."
        if "503" in err_text or "UNAVAILABLE" in err_text:
            err_text = "The AI model is temporarily busy. Please try again in a moment."
        elif "429" in err_text or "RESOURCE_EXHAUSTED" in err_text:
            err_text = "AI rate limit reached. Please wait a few seconds and retry."
        yield _sse_event("error", {"message": err_text})
