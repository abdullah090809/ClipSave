"""
Reads the list of videos in a public TikTok collection or YouTube playlist.

Only the list is read here (ids, titles, thumbnails). The app asks for each video's download link
right before it downloads that video, because those links expire.
"""
import asyncio
import os
import re
from typing import Any, Dict, List, Optional

import yt_dlp
from yt_dlp.networking.impersonate import ImpersonateTarget

from ..config import settings
from ..models import PlaylistResponse, PlaylistVideo
from ..security.logging import log_safe_error, log_safe_info
from .extractor import ExtractionError, _concurrency_semaphore, _thread_pool
from .tiktok_links import expand_tiktok_short_link, is_tiktok_collection, is_tiktok_short_link

_UNAVAILABLE_TITLES = {"[private video]", "[deleted video]", "[unavailable video]"}
_YOUTUBE_ID = re.compile(r"^[\w-]{11}$")


def _run_ytdlp_playlist(url: str, platform: str, limit: int) -> Optional[Dict[str, Any]]:
    """Reads one more than the limit, so the caller can tell that a list is longer than that."""
    ydl_opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        # Follows a short link to its list, but does not open every video in the list.
        "extract_flat": "in_playlist",
        "playlistend": limit + 1,
        "socket_timeout": 10,
        "extractor_retries": 1,
    }
    yt_proxy = os.environ.get("YT_PROXY") or getattr(settings, "YT_PROXY", None)
    if yt_proxy and platform == "youtube":
        ydl_opts["proxy"] = yt_proxy
    # No cookies on purpose: only lists that anyone can open are supported.
    if platform == "tiktok":
        # TikTok tends to ignore clients that do not look like a browser.
        try:
            with yt_dlp.YoutubeDL({**ydl_opts, "impersonate": ImpersonateTarget("chrome")}) as ydl:
                return ydl.extract_info(url, download=False)
        except yt_dlp.utils.YoutubeDLError as e:
            log_safe_error("TikTok list as a browser failed, trying plain", e, url)
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        return ydl.extract_info(url, download=False)


def _https(url: Any) -> Optional[str]:
    if not isinstance(url, str) or not url:
        return None
    if url.startswith("//"):
        return "https:" + url
    return url if url.startswith(("https://", "http://")) else None


def _thumbnail(entry: Dict[str, Any]) -> Optional[str]:
    direct = _https(entry.get("thumbnail"))
    if direct:
        return direct
    # yt-dlp orders thumbnails worst to best. The first is animated on TikTok, so take the last.
    for thumb in reversed(entry.get("thumbnails") or []):
        found = _https((thumb or {}).get("url"))
        if found:
            return found
    return None


def _to_video(entry: Dict[str, Any], platform: str) -> Optional[PlaylistVideo]:
    video_id = str(entry.get("id") or "")
    if platform == "youtube":
        if not _YOUTUBE_ID.match(video_id):
            return None
        url: Optional[str] = f"https://www.youtube.com/watch?v={video_id}"
    else:
        url = _https(entry.get("url") or entry.get("webpage_url"))
    if not video_id or not url:
        return None

    username = entry.get("uploader_id") if platform == "youtube" else entry.get("uploader")
    return PlaylistVideo(
        id=video_id,
        url=url,
        title=entry.get("title") or "Untitled video",
        author=entry.get("channel") or entry.get("uploader") or "Unknown creator",
        authorUsername=str(username).lstrip("@") if username else None,
        durationSeconds=entry.get("duration"),
        thumbnailUrl=_thumbnail(entry),
    )


def _playlist_title(info: Dict[str, Any], platform: str) -> str:
    title = str(info.get("title") or "").strip()
    if platform == "tiktok":
        # yt-dlp names a collection "username-Collection%20name" (taken from its link).
        from urllib.parse import unquote

        match = re.search(r"/@([\w.-]+)/collection/", str(info.get("webpage_url") or ""))
        if match and title.startswith(match.group(1) + "-"):
            title = title[len(match.group(1)) + 1:]
        title = unquote(title).strip()
    return title or ("TikTok collection" if platform == "tiktok" else "YouTube playlist")


def build_playlist_response(info: Dict[str, Any], source_url: str, platform: str, limit: int) -> PlaylistResponse:
    entries = [e for e in (info.get("entries") or []) if e]
    truncated = len(entries) > limit

    videos: List[PlaylistVideo] = []
    seen = set()
    unavailable = 0
    for entry in entries[:limit]:
        if str(entry.get("title") or "").strip().lower() in _UNAVAILABLE_TITLES:
            unavailable += 1
            continue
        video = _to_video(entry, platform)
        if video is None:
            unavailable += 1
        elif video.id not in seen:
            seen.add(video.id)
            videos.append(video)

    if not videos:
        raise ExtractionError(
            code="PLAYLIST_EMPTY",
            message="No public videos were found in this list. It may be private or empty.",
            status_code=404,
        )

    return PlaylistResponse(
        id=str(info.get("id") or ""),
        sourceUrl=source_url,
        platform=platform,
        title=_playlist_title(info, platform),
        author=info.get("channel") or info.get("uploader"),
        videos=videos,
        unavailableCount=unavailable,
        truncated=truncated,
        maxVideos=limit,
    )


def _mock_playlist(url: str, platform: str, limit: int) -> PlaylistResponse:
    if platform == "youtube":
        entries = [
            {"id": f"mockvideo{i:02d}", "title": f"Sample playlist video {i}", "channel": "YouTubeCreator", "duration": 60 * i}
            for i in range(1, 6)
        ]
    else:
        entries = [
            {
                "id": f"73489123891{i}",
                "url": f"https://www.tiktok.com/@creativeuser/video/73489123891{i}",
                "title": f"Sample collection video {i}",
                "uploader": "creativeuser",
                "duration": 15 + i,
            }
            for i in range(1, 6)
        ]
    info = {"id": "mock_playlist", "title": "Sample list (Development Fixture)", "entries": entries}
    return build_playlist_response(info, url, platform, limit)


def _error_from_ytdlp(error: Exception) -> ExtractionError:
    text = str(error).lower()
    if "confirm you" in text and "bot" in text:
        return ExtractionError("YOUTUBE_BOT_CHECK", "YouTube is blocking this server right now. Please try again later.", 503)
    if "private" in text or "log in" in text or "login" in text or "sign in" in text:
        return ExtractionError(
            "PLAYLIST_PRIVATE", "This list is private. Set it to public (or unlisted on YouTube) and try again.", 403
        )
    if "does not exist" in text or "not found" in text or "404" in text or "unviewable" in text:
        return ExtractionError("PLAYLIST_NOT_FOUND", "This list does not exist or is private.", 404)
    if "timed out" in text or "timeout" in text:
        return ExtractionError("EXTRACTOR_TIMEOUT", "TikTok or YouTube did not answer in time. Please try again.", 504)
    if "429" in text or "blocked" in text:
        return ExtractionError("MEDIA_RATE_LIMITED", "The site is limiting requests right now. Try again in a minute.", 429)
    return ExtractionError("PLAYLIST_FAILED", "Could not read this list. Make sure it is public and try again.", 422)


async def extract_playlist(url: str, platform: str) -> PlaylistResponse:
    limit = settings.MAX_PLAYLIST_VIDEOS
    if settings.ENABLE_MOCK_EXTRACTOR:
        return _mock_playlist(url, platform, limit)

    log_safe_info("Reading video list", url)
    async with _concurrency_semaphore:
        loop = asyncio.get_running_loop()
        if is_tiktok_short_link(url):
            url = await loop.run_in_executor(_thread_pool, expand_tiktok_short_link, url)
            if not is_tiktok_short_link(url) and not is_tiktok_collection(url):
                raise ExtractionError("NOT_A_PLAYLIST", "This link is a single video, not a list.", 422)
        try:
            info = await asyncio.wait_for(
                loop.run_in_executor(_thread_pool, _run_ytdlp_playlist, url, platform, limit),
                timeout=settings.REQUEST_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError:
            raise ExtractionError("EXTRACTOR_TIMEOUT", "Reading this list took too long. Please try again.", 504)
        except yt_dlp.utils.YoutubeDLError as e:
            log_safe_error("yt-dlp could not read list", e, url)
            raise _error_from_ytdlp(e)

    if not info or info.get("entries") is None:
        raise ExtractionError("NOT_A_PLAYLIST", "This link is a single video, not a list.", 422)
    return build_playlist_response(info, url, platform, limit)
