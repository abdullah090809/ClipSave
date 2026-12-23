import pytest
import yt_dlp
from httpx import AsyncClient, ASGITransport

from app.main import app
from app.config import settings
from app.routes import resolve as resolve_routes
from app.security.rate_limit import _request_history
from app.security.url_validation import validate_playlist_url
from app.services import extractor, playlist

YT = "https://www.youtube.com/playlist?list=PLabc123"
TT = "https://www.tiktok.com/@imanoreotwe/collection/count-test-7371330159376370462"


@pytest.fixture(autouse=True)
def setup(monkeypatch):
    _request_history.clear()
    # These tests must not depend on DNS
    monkeypatch.setattr(resolve_routes, "verify_url_ssrf_safety", lambda url: (True, ""))


async def post(url, path="/v1/playlist"):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        return await client.post(path, json={"url": url})


@pytest.mark.parametrize("url,expected", [
    (YT, YT),
    ("https://m.youtube.com/playlist?list=PLabc123&si=x", YT),
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc123&index=2", YT),
    ("https://youtu.be/dQw4w9WgXcQ?list=PLabc123", YT),
    (TT, TT),
    (TT + "?is_from_webapp=1", TT),
    ("https://vm.tiktok.com/ZTR45GpSF/", "https://vm.tiktok.com/ZTR45GpSF/"),
])
def test_accepts_list_links(url, expected):
    ok, canonical, _, err = validate_playlist_url(url)
    assert ok, err
    assert canonical == expected


@pytest.mark.parametrize("url", [
    "", "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/playlist?list=WL", "https://www.youtube.com/playlist?list=RDdQw4w9WgXcQ",
    "https://www.youtube.com/playlist?list=PL%0Aabc", "https://www.tiktok.com/@user/video/123",
    "https://www.instagram.com/reel/abc/", "https://evil.com/playlist?list=PLabc123",
    "https://user:pass@www.youtube.com/playlist?list=PLabc123", "ftp://www.youtube.com/playlist?list=PLabc123",
    "https://www.youtube.com:8443/playlist?list=PLabc123", "http://[bad/playlist?list=PLabc123",
])
def test_rejects_other_links(url):
    assert validate_playlist_url(url)[0] is False


@pytest.mark.asyncio
async def test_endpoint_returns_videos_in_order():
    resp = await post(YT)
    assert resp.status_code == 200
    data = resp.json()
    assert data["platform"] == "youtube"
    assert [v["title"][-1] for v in data["videos"]] == ["1", "2", "3", "4", "5"]
    assert (await post("https://www.tiktok.com/@user/video/123")).status_code == 400


def test_youtube_skips_unavailable_and_duplicates():
    info = {"id": "PLabc123", "title": "Mine", "channel": "Me", "entries": [
        {"id": "aaaaaaaaaaa", "title": "One", "channel": "C", "uploader_id": "@c", "duration": 9,
         "thumbnails": [{"url": "https://i/small.jpg"}, {"url": "https://i/big.jpg"}]},
        {"id": "bbbbbbbbbbb", "title": "[Private video]"},
        {"id": "aaaaaaaaaaa", "title": "One"},
        None,
        {"id": "ccccccccccc", "title": "Two"},
    ]}
    out = playlist.build_playlist_response(info, YT, "youtube", 200)
    assert [v.id for v in out.videos] == ["aaaaaaaaaaa", "ccccccccccc"]
    assert out.videos[0].url == "https://www.youtube.com/watch?v=aaaaaaaaaaa"
    assert out.videos[0].thumbnailUrl == "https://i/big.jpg"
    assert out.videos[0].authorUsername == "c"
    assert out.unavailableCount == 1
    assert out.truncated is False


def test_limit_and_empty():
    entries = [{"id": f"{i:011d}", "title": str(i)} for i in range(4)]
    out = playlist.build_playlist_response({"id": "x", "entries": entries}, YT, "youtube", 3)
    assert len(out.videos) == 3 and out.truncated is True
    with pytest.raises(extractor.ExtractionError) as err:
        playlist.build_playlist_response({"id": "x", "entries": []}, YT, "youtube", 3)
    assert err.value.code == "PLAYLIST_EMPTY"


def test_real_ytdlp_reads_a_tiktok_collection(monkeypatch):
    """Runs yt-dlp's own collection code on a made-up TikTok answer."""
    def item(i):
        return {"id": f"70000000000000000{i}", "desc": f"Clip {i}", "author": {"uniqueId": "maker", "nickname": "Maker"},
                "video": {"duration": 12, "cover": "https://p16.tiktokcdn.com/c.jpg"}}
    pages = [{"itemList": [item(1), item(2)], "hasMore": True}, {"itemList": [item(3)], "hasMore": False}]
    monkeypatch.setattr(yt_dlp.extractor.tiktok.TikTokCollectionIE, "_download_json", lambda *a, **k: pages.pop(0))
    url = "https://www.tiktok.com/@maker/collection/My%20moves-7371330159376370462"
    info = playlist._run_ytdlp_playlist(url, "tiktok", 200)
    out = playlist.build_playlist_response(info, url, "tiktok", 200)
    assert out.title == "My moves"
    assert [v.title for v in out.videos] == ["Clip 1", "Clip 2", "Clip 3"]
    assert out.videos[0].url == "https://www.tiktok.com/@maker/video/700000000000000001"
    assert out.videos[0].authorUsername == "maker"
    assert out.videos[0].thumbnailUrl == "https://p16.tiktokcdn.com/c.jpg"


@pytest.mark.asyncio
@pytest.mark.parametrize("message,status,code", [
    ("The playlist does not exist.", 404, "PLAYLIST_NOT_FOUND"),
    ("This playlist is private", 403, "PLAYLIST_PRIVATE"),
    ("something odd", 422, "PLAYLIST_FAILED"),
])
async def test_errors_are_explained(monkeypatch, message, status, code):
    monkeypatch.setattr(settings, "ENABLE_MOCK_EXTRACTOR", False)

    def fail(*args):
        raise yt_dlp.utils.DownloadError(message)
    monkeypatch.setattr(playlist, "_run_ytdlp_playlist", fail)
    resp = await post(YT)
    assert resp.status_code == status
    assert resp.json()["detail"]["code"] == code


@pytest.mark.asyncio
async def test_short_link_to_a_collection_is_reported(monkeypatch):
    monkeypatch.setattr(settings, "ENABLE_MOCK_EXTRACTOR", False)
    monkeypatch.setattr(extractor, "_run_ytdlp_extract", lambda url: {
        "_type": "playlist", "extractor_key": "TikTokCollection", "entries": []})
    resp = await post("https://vm.tiktok.com/ZTR45GpSF/", "/v1/resolve")
    assert resp.status_code == 409
    assert resp.json()["detail"]["code"] == "IS_PLAYLIST"
