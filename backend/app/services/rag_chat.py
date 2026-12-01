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
    get_document_chunks,
    get_documents_by_ids,
    get_recent_messages,
    list_documents,
    match_chunks,
)
from app.core.gemini_pool import (
    _get_key_pool,
    _is_key_failover_error,
    advance_gemini_key,
    get_active_gemini_client,
    run_with_gemini_rotation,
)
from app.services.youtube import search_tutorials

logger = logging.getLogger(__name__)

# ── RAG Chat Constants ────────────────────────────────────────────────────────
SIMILARITY_THRESHOLD = 0.40
TOP_K_CHUNKS = 5
HISTORY_LIMIT = 10
EMBED_DIMENSIONS = 768
FALLBACK_CHAT_MODELS = (
    "gemini-3-flash-preview",
    "gemini-3.1-flash-lite-preview",
    "gemini-2.5-flash",
)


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
    for model_name in _candidate_chat_models():
        try:
            resp = run_with_gemini_rotation(
                lambda client: client.models.generate_content(
                    model=model_name,
                    contents=question,
                    config=types.GenerateContentConfig(
                        system_instruction=INTENT_SYSTEM_INSTRUCTION,
                        response_mime_type="application/json",
                        temperature=0.0,
                        max_output_tokens=120,
                    ),
                )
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
    """Embed the user's question with Gemini (768 dims, RETRIEVAL_QUERY), rotating keys on quota limits."""
    result = run_with_gemini_rotation(
        lambda client: client.models.embed_content(
            model=settings.gemini_embed_model,
            contents=question,
            config=types.EmbedContentConfig(
                output_dimensionality=EMBED_DIMENSIONS,
                task_type="RETRIEVAL_QUERY",
            ),
        )
    )
    return list(result.embeddings[0].values)


def retrieve_context(question: str, user_id: str) -> list[dict[str, Any]]:
    """
    Find top-K matching chunks for `user_id` above SIMILARITY_THRESHOLD.
    If the user asks to summarize a specific document (or their documents),
    ensures chunks from that document are retrieved even if query similarity is low.
    Returns numbered source dicts ready for prompting and UI display.
    """
    q_lower = question.lower()
    is_summary_request = any(w in q_lower for w in ("summarize", "summary", "overview", "key points", "takeaways"))

    # Check if the question explicitly references a ready document by title or file_name
    if is_summary_request:
        user_docs = [d for d in list_documents(user_id) if d.get("status") == "ready"]
        matched_doc = None
        for d in user_docs:
            title = (d.get("title") or "").strip().lower()
            fname = (d.get("file_name") or "").strip().lower()
            if (title and title in q_lower) or (fname and fname in q_lower):
                matched_doc = d
                break

        if matched_doc:
            doc_chunks = get_document_chunks(matched_doc["id"], user_id, limit=TOP_K_CHUNKS)
            if doc_chunks:
                doc_title = matched_doc.get("file_name") or matched_doc.get("title") or "Document"
                return [
                    {
                        "number": idx,
                        "chunk_id": c.get("id"),
                        "document_id": matched_doc["id"],
                        "title": doc_title,
                        "content": c.get("content", ""),
                        "similarity": 1.0,
                    }
                    for idx, c in enumerate(doc_chunks, start=1)
                ]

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
    if not filtered and is_summary_request and raw_matches:
        filtered = raw_matches[:TOP_K_CHUNKS]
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


VOICE_MODE_INSTRUCTION = (
    "\n\nVoice Conversation Mode:\n"
    "The user is speaking to you. Answer in a short, natural, conversational way, "
    "2 to 4 sentences, no markdown, no bullet lists, no URLs read aloud. "
    "If tutorial videos are found, say you found some tutorials and that they are on the screen."
)


def stream_rag_chat(
    *,
    user_id: str,
    conversation_id: str,
    conversation_title: str,
    question: str,
    voice_mode: bool = False,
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

        # 5. Build prompt & stream from Gemini (rotating keys on 429/quota + model fallback on 503)
        contents = _build_contents(history, sources, question)

        # In voice_mode, fetch tutorials before generating text if learning intent is detected
        # so the spoken reply accurately mentions when tutorials were found on screen.
        videos: list[dict[str, Any]] = []
        videos_fetched = False
        system_instruction = SYSTEM_INSTRUCTION
        if voice_mode:
            system_instruction += VOICE_MODE_INSTRUCTION
            if youtube_query:
                videos = search_tutorials(youtube_query, max_results=3)
                videos_fetched = True
                if videos:
                    system_instruction += (
                        "\n[Note: Tutorial videos were found for this topic and will be displayed on screen.]"
                    )

        full_reply_parts: list[str] = []
        last_stream_exc: Exception | None = None
        pool_size = max(1, len(_get_key_pool()))

        for model_name in _candidate_chat_models():
            stream_succeeded = False
            for _key_attempt in range(pool_size):
                client, key_idx, total_keys = get_active_gemini_client()
                try:
                    stream = client.models.generate_content_stream(
                        model=model_name,
                        contents=contents,
                        config=types.GenerateContentConfig(
                            system_instruction=system_instruction,
                            temperature=0.3,
                        ),
                    )
                    for chunk in stream:
                        text = getattr(chunk, "text", None)
                        if text:
                            full_reply_parts.append(text)
                            yield _sse_event("token", {"text": text})
                    last_stream_exc = None
                    stream_succeeded = True
                    break
                except Exception as exc:
                    last_stream_exc = exc
                    if full_reply_parts:
                        # Partial response already streamed to user; don't restart mid-answer
                        raise
                    if _is_key_failover_error(exc) and _key_attempt + 1 < total_keys:
                        # Project-level daily FreeTier quota affects all keys in the same project;
                        # move directly to the next fallback model instead of looping 10x.
                        if "PerDay" in str(exc) or "FreeTier" in str(exc):
                            logger.warning("Daily quota reached on %s; switching to fallback model", model_name)
                            break
                        advance_gemini_key(key_idx, total_keys)
                        continue
                    logger.warning("Chat stream failed on %s (%s), trying fallback", model_name, exc)
                    break
            if stream_succeeded:
                break

        if last_stream_exc is not None:
            raise last_stream_exc

        full_reply = "".join(full_reply_parts).strip()

        # 6. Fetch YouTube tutorials after text finishes streaming (or emit pre-fetched ones)
        if youtube_query:
            yield _sse_event("videos_loading", {"loading": True})
            if not videos_fetched:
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
        elif "PerDay" in err_text or "FreeTier" in err_text:
            err_text = "Gemini Free Tier daily quota reached (20 requests/day). Please retry later or use a key from another Google Cloud project."
        elif "429" in err_text or "RESOURCE_EXHAUSTED" in err_text:
            err_text = "AI rate limit reached. Please wait a few seconds and retry."
        yield _sse_event("error", {"message": err_text})
