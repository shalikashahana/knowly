"""
Central API router — all versioned sub-routers mount here.
"""
from fastapi import APIRouter

from app.api.v1.agent_routes    import router as agent_router
from app.api.v1.chat            import router as chat_router
from app.api.v1.conversations   import router as conversations_router
from app.api.v1.documents       import router as docs_router
from app.api.v1.health          import router as health_router
from app.api.v1.livekit_routes  import router as livekit_router
from app.api.v1.me              import router as me_router
from app.api.v1.voice           import router as voice_router

api_router = APIRouter()

# ── Sub-routers ───────────────────────────────────────────────────────────────
api_router.include_router(health_router,        prefix="/health",        tags=["health"])
api_router.include_router(me_router,            prefix="/me",            tags=["auth"])
api_router.include_router(docs_router,          prefix="/documents",     tags=["documents"])
api_router.include_router(chat_router,          prefix="/chat",          tags=["chat"])
api_router.include_router(conversations_router, prefix="/conversations", tags=["conversations"])
api_router.include_router(voice_router,         prefix="/voice",         tags=["voice"])
api_router.include_router(livekit_router,       prefix="/livekit",       tags=["livekit"])
api_router.include_router(agent_router,         prefix="/agent",         tags=["agent"])

# Future routers — uncomment as features are built:
# from app.api.v1.chat      import router as chat_router
# from app.api.v1.documents import router as docs_router
# from app.api.v1.videos    import router as videos_router
# api_router.include_router(chat_router,   prefix="/chat",      tags=["chat"])
# api_router.include_router(docs_router,   prefix="/documents", tags=["documents"])
# api_router.include_router(videos_router, prefix="/videos",    tags=["videos"])
