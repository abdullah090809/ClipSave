"""
Follows TikTok short links (vm.tiktok.com, vt.tiktok.com, tiktok.com/t/...) without opening the page
they lead to. TikTok often leaves servers waiting on that page, but the short link itself answers at
once with the address we need.
"""
import re
from urllib.parse import urljoin, urlparse

import httpx

from ..security.logging import log_safe_error
from ..security.url_validation import ALLOWED_TIKTOK_HOSTS

_SHORT_HOSTS = {"vm.tiktok.com", "vt.tiktok.com"}
_MAX_HOPS = 4
_HEADERS = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36"}


def is_tiktok_short_link(url: str) -> bool:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    return host in _SHORT_HOSTS or (host in ALLOWED_TIKTOK_HOSTS and parsed.path.startswith("/t/"))


def is_tiktok_collection(url: str) -> bool:
    parsed = urlparse(url)
    return (parsed.hostname or "").lower() in ALLOWED_TIKTOK_HOSTS and bool(
        re.fullmatch(r"/@[\w.-]+/collection/[^/]+-\d+/?", parsed.path)
    )


def expand_tiktok_short_link(url: str) -> str:
    """Returns the full TikTok address, or the same link when it could not be followed."""
    current = url
    try:
        with httpx.Client(follow_redirects=False, timeout=8.0, headers=_HEADERS) as client:
            for _ in range(_MAX_HOPS):
                if not is_tiktok_short_link(current):
                    break
                with client.stream("GET", current) as response:
                    location = response.headers.get("location")
                if not location:
                    return url
                current = urljoin(current, location)
                parsed = urlparse(current)
                # Never follow a redirect away from TikTok.
                if parsed.scheme not in ("http", "https") or (parsed.hostname or "").lower() not in ALLOWED_TIKTOK_HOSTS:
                    return url
    except (httpx.HTTPError, ValueError) as e:
        log_safe_error("Could not follow TikTok short link", e, url)
        return url

    parsed = urlparse(current)
    if is_tiktok_short_link(current) or not re.match(r"/@[^/]*/\w+/", parsed.path):
        return url
    # The rest of the address is only share tracking.
    return f"https://www.tiktok.com{parsed.path}"
