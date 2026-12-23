import httpx
import pytest
from httpx import AsyncClient, ASGITransport

from app.config import settings
from app.main import app
from app.routes import resolve as resolve_routes
from app.security.rate_limit import _request_history
from app.services import extractor, playlist, tiktok_links

SHORT = "https://vt.tiktok.com/ZS9aW8FpCs2k7-peNAl/"
COLLECTION = "https://www.tiktok.com/@vegitobluemui/collection/JJS-7707681396971244296"
VIDEO = "https://www.tiktok.com/@maker/video/7722008066324991262"


@pytest.fixture
def redirects(monkeypatch):
    """Answers short links with a redirect. Opening any other page fails the test."""
    table = {}

    def handle(request):
        target = table[str(request.url)]
        if target is None:
            raise httpx.ReadTimeout("Read timed out")
        return httpx.Response(302, headers={"location": target})

    real = httpx.Client
    monkeypatch.setattr(tiktok_links.httpx, "Client", lambda **k: real(transport=httpx.MockTransport(handle), **k))
    return table


def test_reads_the_address_without_opening_the_page(redirects):
    redirects[SHORT] = COLLECTION + "?_d=abc&utm_source=copy"
    assert tiktok_links.expand_tiktok_short_link(SHORT) == COLLECTION


def test_follows_several_hops(redirects):
    redirects[SHORT] = "https://www.tiktok.com/t/ZTabc/"
    redirects["https://www.tiktok.com/t/ZTabc/"] = VIDEO + "?_r=1"
    assert tiktok_links.expand_tiktok_short_link(SHORT) == VIDEO


@pytest.mark.parametrize("target", [
    "http://169.254.169.254/latest", "https://evil.com/@a/collection/x-1", "file:///etc/passwd",
    "https://www.tiktok.com/login", "https://www.tiktok.com/", None,
])
def test_keeps_the_link_when_the_target_is_not_usable(redirects, target):
    redirects[SHORT] = target
    assert tiktok_links.expand_tiktok_short_link(SHORT) == SHORT


@pytest.mark.asyncio
async def test_shared_collection_link_end_to_end(redirects, monkeypatch):
    _request_history.clear()
    monkeypatch.setattr(settings, "ENABLE_MOCK_EXTRACTOR", False)
    monkeypatch.setattr(resolve_routes, "verify_url_ssrf_safety", lambda url: (True, ""))
    redirects[SHORT] = COLLECTION + "?_d=abc"
    seen = []

    def read(url, platform, limit):
        seen.append(url)
        return {"id": "1", "title": "vegitobluemui-JJS", "webpage_url": url,
                "entries": [{"id": "5", "url": VIDEO, "title": "Mahito moveset"}]}
    monkeypatch.setattr(playlist, "_run_ytdlp_playlist", read)
    monkeypatch.setattr(extractor, "_run_ytdlp_extract", lambda url: pytest.fail("must not open the page"))

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        first = await client.post("/v1/resolve", json={"url": SHORT})
        assert (first.status_code, first.json()["detail"]["code"]) == (409, "IS_PLAYLIST")
        second = await client.post("/v1/playlist", json={"url": SHORT})
    assert second.status_code == 200
    assert second.json()["title"] == "JJS"
    assert seen == [COLLECTION]
