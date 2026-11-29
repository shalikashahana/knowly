"""
Rate limiting for Knowly API.

Uses slowapi (a Starlette/FastAPI wrapper for limits).
Default limits:
  /api/chat       — 20 requests / minute per IP  (SSE is expensive)
  /api/documents  — 10 requests / minute per IP  (embedding is expensive)
  Global default  — 200 requests / minute per IP

Usage:
  from app.core.limiter import limiter
  @router.post("")
  @limiter.limit("20/minute")
  async def my_endpoint(request: Request, ...):
      ...
"""
from slowapi import Limiter
from slowapi.util import get_remote_address

# Key function: rate-limit by client IP.
# If you're behind a trusted proxy (Render, Vercel, Nginx), consider
# using X-Forwarded-For instead — but validate the proxy header carefully.
limiter = Limiter(key_func=get_remote_address, default_limits=["200/minute"])
