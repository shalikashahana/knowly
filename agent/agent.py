"""
Knowly LiveKit Voice Agent (based on agent-starter-python).

Runs an AgentSession using LiveKit Inference (STT, LLM, TTS, Turn Detection),
calls Knowly's internal /api/agent/* endpoints for RAG + YouTube + history,
and publishes structured sources/videos to the React frontend over LiveKit data packets.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
from pathlib import Path

import httpx
from dotenv import load_dotenv
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    JobContext,
    RunContext,
    cli,
    function_tool,
    inference,
    room_io,
)
from livekit.plugins import silero

load_dotenv(Path(__file__).resolve().parent / ".env")

logger = logging.getLogger("knowly.agent")

SYSTEM_INSTRUCTIONS = (
    "You are Knowly's voice assistant. Speak in a short, natural, warm, conversational way, "
    "2 to 4 sentences. No markdown, no lists, never read URLs aloud. If the user greets you, "
    "greet them back. For questions that may be answered by the user's uploaded documents, "
    "use the search_documents tool. When the user wants to learn something or asks for "
    "tutorials or videos, use the find_videos tool and say you found some tutorials and that "
    "they are on the screen. If the documents do not contain the answer, say so briefly and "
    "answer from general knowledge."
)

AGENT_NAME = (os.getenv("LIVEKIT_AGENT_NAME") or "knowly-voice-agent").strip()


class KnowlyAssistant(Agent):
    """Voice agent wired to Knowly's internal RAG, YouTube, and history endpoints."""

    def __init__(
        self,
        *,
        uid: str,
        conversation_id: str,
        room,
        http_client: httpx.AsyncClient,
    ) -> None:
        super().__init__(instructions=SYSTEM_INSTRUCTIONS)
        self.uid = uid
        self.conversation_id = conversation_id
        self.room = room
        self.http = http_client
        self.pending_sources: list[dict] = []
        self.pending_videos: list[dict] = []

    def _backend_url(self) -> str:
        url = (os.getenv("KNOWLY_BACKEND_URL") or "").strip().rstrip("/")
        if not url:
            raise RuntimeError("KNOWLY_BACKEND_URL environment variable is not set.")
        return url

    def _agent_headers(self) -> dict[str, str]:
        secret = (os.getenv("AGENT_SHARED_SECRET") or "").strip()
        if not secret:
            raise RuntimeError("AGENT_SHARED_SECRET environment variable is not set.")
        return {
            "X-Agent-Secret": secret,
            "Content-Type": "application/json",
        }

    async def _publish_data(self, topic: str, payload: dict) -> None:
        try:
            raw = json.dumps(payload).encode("utf-8")
            await self.room.local_participant.publish_data(
                raw,
                reliable=True,
                topic=topic,
            )
        except Exception as exc:
            logger.warning("Failed to publish LiveKit data (%s): %s", topic, exc)

    @function_tool
    async def search_documents(self, context: RunContext, query: str) -> str:
        """Search the user's uploaded documents for answers to their question."""
        logger.info("[Agent] tool search_documents called (uid=%s, query=%r)", self.uid, query)
        try:
            res = await self.http.post(
                f"{self._backend_url()}/api/agent/retrieve",
                headers=self._agent_headers(),
                json={"uid": self.uid, "query": query},
                timeout=15.0,
            )
            res.raise_for_status()
            sources = res.json().get("sources", [])
            self.pending_sources = sources
            await self._publish_data("knowly.sources", {"sources": sources})

            if not sources:
                return "No matching excerpts were found in the user's uploaded documents."

            formatted = "\n\n".join(
                f"[{s.get('number')}] From {s.get('title', 'document')}: {s.get('content', '')}"
                for s in sources
            )
            logger.info("[Agent] search_documents returned %d sources", len(sources))
            return f"Document excerpts:\n{formatted}"
        except Exception as exc:
            logger.warning("[Agent] search_documents failed: %s", type(exc).__name__)
            return (
                "I had trouble reaching the user's documents right now. "
                "Briefly apologize for the trouble and answer from general knowledge if possible."
            )

    @function_tool
    async def find_videos(self, context: RunContext, query: str) -> str:
        """Find helpful YouTube tutorial videos when the user wants to learn something."""
        logger.info("[Agent] tool find_videos called (query=%r)", query)
        try:
            res = await self.http.post(
                f"{self._backend_url()}/api/agent/videos",
                headers=self._agent_headers(),
                json={"query": query},
                timeout=15.0,
            )
            res.raise_for_status()
            videos = res.json().get("videos", [])
            self.pending_videos = videos
            await self._publish_data("knowly.videos", {"videos": videos})

            if not videos:
                return "No tutorial videos were found for that query."

            titles = ", ".join(v.get("title", "video") for v in videos[:3])
            logger.info("[Agent] find_videos returned %d videos", len(videos))
            return (
                f"Found {len(videos)} tutorial videos ({titles}) and sent them to the user's screen. "
                "Tell the user you found some tutorials and they are on the screen. Do not read URLs aloud."
            )
        except Exception as exc:
            logger.warning("[Agent] find_videos failed: %s", type(exc).__name__)
            return "I had trouble searching for videos right now, so answer the question directly."

    async def save_turn(self, role: str, content: str) -> None:
        if not content or not self.conversation_id:
            return
        sources = self.pending_sources if role == "assistant" else []
        videos = self.pending_videos if role == "assistant" else []
        if role == "assistant":
            self.pending_sources = []
            self.pending_videos = []

        try:
            await self.http.post(
                f"{self._backend_url()}/api/agent/save",
                headers=self._agent_headers(),
                json={
                    "uid": self.uid,
                    "conversation_id": self.conversation_id,
                    "role": role,
                    "content": content,
                    "sources": sources,
                    "videos": videos,
                },
                timeout=10.0,
            )
            if role == "assistant":
                await self._publish_data(
                    "knowly.turn",
                    {
                        "conversation_id": self.conversation_id,
                        "role": role,
                        "content": content,
                        "sources": sources,
                        "videos": videos,
                    },
                )
            logger.info("[Agent] saved %s turn (conv=%s)", role, self.conversation_id)
        except Exception as exc:
            logger.warning("[Agent] failed to save %s turn: %s", role, type(exc).__name__)


server = AgentServer()


def _extract_user_context(ctx: JobContext) -> tuple[str, str]:
    """Read verified uid and conversation_id from dispatch metadata or participant."""
    uid = ""
    conversation_id = ""
    for raw in (ctx.job.metadata,):
        if raw:
            try:
                data = json.loads(raw)
                uid = str(data.get("uid") or uid)
                conversation_id = str(data.get("conversation_id") or conversation_id)
            except Exception:
                pass

    for participant in ctx.room.remote_participants.values():
        if not uid and participant.identity:
            uid = participant.identity
        if not conversation_id:
            conversation_id = participant.attributes.get("conversation_id", "")
        if not conversation_id and participant.metadata:
            try:
                pdata = json.loads(participant.metadata)
                conversation_id = str(pdata.get("conversation_id") or "")
            except Exception:
                pass
    return uid, conversation_id


@server.rtc_session(agent_name=AGENT_NAME)
async def entrypoint(ctx: JobContext) -> None:
    await ctx.connect()
    participant = await ctx.wait_for_participant()
    uid, conversation_id = _extract_user_context(ctx)
    if not uid:
        uid = participant.identity

    logger.info(
        "[Agent] joined room=%s participant=%s conv=%s",
        ctx.room.name,
        uid,
        conversation_id,
    )

    stt_model = (os.getenv("LIVEKIT_STT_MODEL") or "deepgram/nova-3").strip()
    llm_model = (os.getenv("LIVEKIT_LLM_MODEL") or "openai/gpt-4.1-mini").strip()
    tts_model = (os.getenv("LIVEKIT_TTS_MODEL") or "cartesia/sonic-3").strip()
    tts_voice = (os.getenv("LIVEKIT_TTS_VOICE") or "9626c31c-bec5-4cca-baa8-f8ba9e84c8bc").strip()

    http_client = httpx.AsyncClient()
    assistant = KnowlyAssistant(
        uid=uid,
        conversation_id=conversation_id,
        room=ctx.room,
        http_client=http_client,
    )

    session = AgentSession(
        stt=inference.STT(stt_model, language="en"),
        llm=inference.LLM(llm_model),
        tts=inference.TTS(tts_model, voice=tts_voice),
        vad=silero.VAD.load(),
        allow_interruptions=True,
    )

    @session.on("conversation_item_added")
    def on_item(ev) -> None:
        item = getattr(ev, "item", None)
        if not item:
            return
        role = getattr(item, "role", None)
        text = getattr(item, "text_content", None)
        if not text and hasattr(item, "content"):
            content = item.content
            if isinstance(content, str):
                text = content
            elif isinstance(content, list):
                text = " ".join(str(c) for c in content if isinstance(c, str))
        if role in ("user", "assistant") and text and text.strip():
            asyncio.create_task(assistant.save_turn(role, text.strip()))

    try:
        await session.start(
            agent=assistant,
            room=ctx.room,
            room_options=room_io.RoomOptions(
                audio_input=room_io.AudioInputOptions(),
            ),
        )
        await session.generate_reply(
            instructions="Greet the user warmly in one short sentence and ask how you can help."
        )
    finally:
        # Close HTTP client only when room disconnects
        ctx.add_shutdown_callback(http_client.aclose)


if __name__ == "__main__":
    cli.run_app(server)
