"""
YouTube Data API v3 tutorial search with 24-hour in-memory cache and ranking.

Quota-friendly design:
  - Each search.list call costs 100 quota units (out of 10,000/day).
  - Results are cached in memory for 24 hours per normalized query.
  - Any API/quota error logs a warning and returns [] so chat never fails.
"""
from __future__ import annotations

import logging
import re
import time
from typing import Any

from googleapiclient.discovery import build

from app.core.config import settings

logger = logging.getLogger(__name__)

# 24-hour cache: normalized_query -> (expires_at_epoch, videos_list)
_CACHE_TTL_SECONDS = 24 * 60 * 60
_video_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}

_DURATION_RE = re.compile(r"^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$")


def _parse_iso_duration(iso_str: str) -> tuple[int, str]:
    """
    Parse ISO-8601 duration (e.g. 'PT12M34S', 'PT1H4M5S') into
    (total_seconds, formatted_label).
    """
    match = _DURATION_RE.match(iso_str or "")
    if not match:
        return 0, "0:00"

    hours = int(match.group(1) or 0)
    minutes = int(match.group(2) or 0)
    seconds = int(match.group(3) or 0)
    total = hours * 3600 + minutes * 60 + seconds

    if hours > 0:
        return total, f"{hours}:{minutes:02d}:{seconds:02d}"
    return total, f"{minutes}:{seconds:02d}"


def _is_short(title: str, duration_seconds: int) -> bool:
    """Exclude YouTube Shorts (<= 60s or explicitly tagged #shorts)."""
    if duration_seconds <= 60:
        return True
    if "#short" in title.lower():
        return True
    return False


def search_tutorials(query: str, max_results: int = 3) -> list[dict[str, Any]]:
    """
    Search YouTube for tutorial videos matching `query`.
    Returns top 3 ranked videos (prefers > 4 min duration, higher views, no Shorts).
    Fails silently with [] if API key is missing or quota is exceeded.
    """
    clean_query = " ".join(query.strip().split())
    if not clean_query:
        return []

    cache_key = clean_query.lower()
    now = time.time()

    # 1. Check 24-hour in-memory cache
    cached = _video_cache.get(cache_key)
    if cached is not None:
        expires_at, cached_videos = cached
        if now < expires_at:
            logger.info("YouTube cache hit for query=%r", clean_query)
            return cached_videos[:max_results]
        _video_cache.pop(cache_key, None)

    api_key = settings.youtube_api_key.strip()
    if not api_key:
        logger.warning("YOUTUBE_API_KEY is not set; skipping YouTube search.")
        return []

    try:
        youtube = build("youtube", "v3", developerKey=api_key, cache_discovery=False)

        # 2. search.list (maxResults=6, embeddable, English, moderate safeSearch)
        search_resp = (
            youtube.search()
            .list(
                part="snippet",
                q=clean_query,
                type="video",
                maxResults=6,
                relevanceLanguage="en",
                safeSearch="moderate",
                videoEmbeddable="true",
            )
            .execute()
        )

        items = search_resp.get("items", [])
        video_ids = [
            item["id"]["videoId"]
            for item in items
            if item.get("id", {}).get("videoId")
        ]
        if not video_ids:
            _video_cache[cache_key] = (now + _CACHE_TTL_SECONDS, [])
            return []

        # 3. videos.list to fetch duration and view count
        details_resp = (
            youtube.videos()
            .list(
                part="snippet,contentDetails,statistics",
                id=",".join(video_ids),
            )
            .execute()
        )

        candidates: list[dict[str, Any]] = []
        for v in details_resp.get("items", []):
            vid = v.get("id")
            snippet = v.get("snippet", {})
            content = v.get("contentDetails", {})
            stats = v.get("statistics", {})

            title = snippet.get("title", "")
            duration_sec, duration_label = _parse_iso_duration(
                content.get("duration", "")
            )
            if _is_short(title, duration_sec):
                continue

            thumbs = snippet.get("thumbnails", {})
            thumb_url = (
                thumbs.get("high", {}).get("url")
                or thumbs.get("medium", {}).get("url")
                or thumbs.get("default", {}).get("url")
                or ""
            )
            view_count = int(stats.get("viewCount", 0) or 0)

            candidates.append(
                {
                    "id": vid,
                    "title": title,
                    "channel": snippet.get("channelTitle", ""),
                    "thumbnail": thumb_url,
                    "duration": duration_label,
                    "duration_seconds": duration_sec,
                    "view_count": view_count,
                    "url": f"https://www.youtube.com/watch?v={vid}",
                }
            )

        # 4. Rank: prefer > 4 minutes (240s), then higher view count
        candidates.sort(
            key=lambda c: (c["duration_seconds"] > 240, c["view_count"]),
            reverse=True,
        )

        top = candidates[:max_results]
        _video_cache[cache_key] = (now + _CACHE_TTL_SECONDS, top)
        return top

    except Exception as exc:
        logger.warning("YouTube search failed (returning no videos): %s", exc)
        return []
