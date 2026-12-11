import pytest
from httpx import AsyncClient, ASGITransport
from app.main import app
from app.security.rate_limit import _request_history


@pytest.fixture(autouse=True)
def clear_rate_limits():
    _request_history.clear()


@pytest.mark.asyncio
async def test_root_endpoint():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert "ClipSave" in data["app"]


@pytest.mark.asyncio
async def test_healthz_and_readyz():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/healthz")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "ok"
        assert "ClipSave" in data["app"]

        ready_resp = await client.get("/readyz")
        assert ready_resp.status_code == 200
        assert ready_resp.json()["status"] == "ready"


@pytest.mark.asyncio
async def test_stream_nonexistent_session():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/v1/stream/nonexistent_session_id_404")
        assert resp.status_code == 404
        detail = resp.json()["detail"]
        msg = detail["message"] if isinstance(detail, dict) else detail
        assert "Stream session expired" in msg


@pytest.mark.asyncio
async def test_resolve_valid_mock_url():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        payload = {"url": "https://www.tiktok.com/@creativeuser/video/734891238910"}
        resp = await client.post("/v1/resolve", json=payload)
        assert resp.status_code == 200
        data = resp.json()
        assert data["id"] == "mock_test_123"
        assert data["sourceUrl"] == payload["url"]
        assert data["platform"] == "tiktok"
        assert "mediaUrl" in data
        assert data["mediaUrl"].startswith("http")
        assert "title" in data
        assert "author" in data
        assert "availableFormats" in data
        assert len(data["availableFormats"]) >= 2
        # Check audio option is present
        assert any(f["quality"] == "audio" and f["extension"] == "mp3" for f in data["availableFormats"])


@pytest.mark.asyncio
async def test_resolve_valid_youtube_url():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        payload = {"url": "https://www.youtube.com/watch?v=aqz-KE-bpKQ"}
        resp = await client.post("/v1/resolve", json=payload)
        assert resp.status_code == 200
        data = resp.json()
        assert data["id"] == "mock_yt_123"
        assert data["sourceUrl"] == payload["url"]
        assert data["platform"] == "youtube"
        assert "availableFormats" in data
        # Check that 1080p, 720p, 360p, and audio only are provided
        quality_ids = [f["id"] for f in data["availableFormats"]]
        assert "1080p" in quality_ids
        assert "720p" in quality_ids
        assert "360p" in quality_ids
        assert "audio" in quality_ids


@pytest.mark.asyncio
async def test_resolve_valid_youtube_shorts_url():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        payload = {"url": "https://www.youtube.com/shorts/dQw4w9WgXcQ"}
        resp = await client.post("/v1/resolve", json=payload)
        assert resp.status_code == 200
        data = resp.json()
        assert data["platform"] == "youtube"
        assert len(data["availableFormats"]) > 0


@pytest.mark.asyncio
async def test_resolve_valid_instagram_url():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        payload = {"url": "https://www.instagram.com/reel/C8q8q0_PzZg/"}
        resp = await client.post("/v1/resolve", json=payload)
        assert resp.status_code == 200
        data = resp.json()
        assert data["id"] == "mock_ig_123"
        assert data["sourceUrl"] == payload["url"]
        assert data["platform"] == "instagram"
        assert "availableFormats" in data
        assert any(f["isVideo"] for f in data["availableFormats"])
        assert any(f["quality"] == "audio" for f in data["availableFormats"])


@pytest.mark.asyncio
async def test_resolve_valid_facebook_url():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        payload = {"url": "https://www.facebook.com/reel/1022646279145698"}
        resp = await client.post("/v1/resolve", json=payload)
        assert resp.status_code == 200
        data = resp.json()
        assert data["id"] == "mock_fb_123"
        assert data["sourceUrl"] == payload["url"]
        assert data["platform"] == "facebook"
        assert "availableFormats" in data
        assert any(f["isVideo"] for f in data["availableFormats"])
        assert any(f["quality"] == "audio" for f in data["availableFormats"])



@pytest.mark.asyncio
async def test_resolve_invalid_domain_rejected():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        payload = {"url": "https://attacker.example/malicious"}
        resp = await client.post("/v1/resolve", json=payload)
        assert resp.status_code == 400
        err = resp.json()
        assert err["detail"]["code"] == "INVALID_URL"


@pytest.mark.asyncio
async def test_resolve_malformed_json():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/v1/resolve",
            content=b"{malformed json",
            headers={"Content-Type": "application/json"},
        )
        assert resp.status_code == 422


@pytest.mark.asyncio
async def test_resolve_missing_url_field():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/v1/resolve", json={"wrongKey": "https://tiktok.com"})
        assert resp.status_code == 422


@pytest.mark.asyncio
async def test_resolve_non_string_url():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/v1/resolve", json={"url": 99999})
        assert resp.status_code == 422


@pytest.mark.asyncio
async def test_security_headers_present():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/healthz")
        assert "x-request-id" in resp.headers
        assert resp.headers["x-content-type-options"] == "nosniff"
        assert resp.headers["x-frame-options"] == "DENY"
        assert resp.headers["server"] == "ClipSave-Resolver"


@pytest.mark.asyncio
async def test_request_id_forwarding():
    custom_id = "clipsave-trace-test-uuid-999"
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/healthz", headers={"X-Request-ID": custom_id})
        assert resp.headers.get("x-request-id") == custom_id


@pytest.mark.asyncio
async def test_cors_local_network_origin():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        headers = {
            "Origin": "http://192.168.1.100:8081",
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "Content-Type",
        }
        resp = await client.options("/v1/resolve", headers=headers)
        assert resp.status_code == 200
        assert resp.headers.get("access-control-allow-origin") == "http://192.168.1.100:8081"


@pytest.mark.asyncio
async def test_video_with_audio_priority():
    from app.services.extractor import extract_media_metadata, _stream_sessions
    from unittest.mock import patch

    # Mock formats where format 0 has video+audio, format 1 is video-only, format 2 is audio-only
    mock_info = {
        "id": "ig_test_audio",
        "extractor_key": "Instagram",
        "title": "IG Video With Audio",
        "uploader": "testuser",
        "duration": 15,
        "formats": [
            {
                "format_id": "prog_720",
                "url": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
                "vcodec": "avc1",
                "acodec": "mp4a",
                "height": 720,
                "protocol": "https",
                "ext": "mp4",
                "filesize": 10000000,
            },
            {
                "format_id": "dash_video_1080",
                "url": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
                "vcodec": "avc1",
                "acodec": "none",
                "height": 1080,
                "protocol": "https",
                "ext": "mp4",
                "filesize": 15000000,
            },
            {
                "format_id": "dash_audio",
                "url": "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
                "vcodec": "none",
                "acodec": "mp4a",
                "protocol": "https",
                "ext": "m4a",
                "filesize": 1500000,
            },
        ],
    }

    from app.config import settings
    with patch.object(settings, "ENABLE_MOCK_EXTRACTOR", False):
        with patch("app.services.extractor.settings.ENABLE_MOCK_EXTRACTOR", False):
            with patch("app.services.extractor._run_ytdlp_extract", return_value=mock_info):
                result = await extract_media_metadata("https://www.instagram.com/reel/C8q8q0_PzZg/", base_url="http://test")
                assert result.platform == "instagram"
                # Every real resolution is offered, best first: 1080p (video-only, joined with the
                # audio track) then 720p (already has audio), then the audio-only option.
                video_formats = [f for f in result.availableFormats if f.isVideo]
                assert [f.quality for f in video_formats] == ["1080p", "720p"]
                assert result.availableFormats[-1].quality == "audio"
                base = "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/"

                s1080 = _stream_sessions.get(video_formats[0].mediaUrl.split("/")[-1])
                assert s1080["media_url"] == base + "ForBiggerEscapes.mp4"
                assert s1080["audio_url"] == base + "ForBiggerFun.mp4"  # silent video gets the audio track

                s720 = _stream_sessions.get(video_formats[1].mediaUrl.split("/")[-1])
                # Must be the URL that has audio included, with nothing extra to join
                assert s720["media_url"] == base + "ForBiggerBlazes.mp4"
                assert s720["audio_url"] is None


@pytest.mark.asyncio
async def test_facebook_cannot_parse_data_gives_clear_message(monkeypatch):
    """yt-dlp's raw 'Cannot parse data' text for Facebook becomes a readable error."""
    import yt_dlp
    from app.services import extractor
    from app.services.extractor import ExtractionError

    monkeypatch.setattr(extractor.settings, "ENABLE_MOCK_EXTRACTOR", False, raising=False)

    def boom(url):
        raise yt_dlp.utils.DownloadError(
            "ERROR: [facebook] 292352658528292936: Cannot parse data; please report this issue"
        )

    monkeypatch.setattr(extractor, "_run_ytdlp_extract", boom)
    with pytest.raises(ExtractionError) as exc:
        await extractor.extract_media_metadata("https://www.facebook.com/reel/292352658528292936")
    assert exc.value.code == "FACEBOOK_UNREADABLE"
    assert "private" in exc.value.message.lower()
    assert "yt-dlp" not in exc.value.message
