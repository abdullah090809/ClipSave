"""TikTok / Instagram / Facebook must report the real resolutions yt-dlp finds,
not a hardcoded "1080p"."""
import asyncio
from unittest.mock import patch

from app.services import extractor
from app.services.extractor import _format_resolution, _pick_video_tiers


def _direct(_f):
    return True


def fmt(fid, w, h, vcodec="h264", acodec="aac", ext="mp4", tbr=1000, **kw):
    return {
        "format_id": fid, "url": f"https://cdn.example/{fid}.mp4", "width": w, "height": h,
        "vcodec": vcodec, "acodec": acodec, "ext": ext, "tbr": tbr, "protocol": "https", **kw,
    }


def test_resolution_uses_short_side_and_snaps():
    assert _format_resolution({"width": 1080, "height": 1920}) == 1080  # vertical
    assert _format_resolution({"width": 1920, "height": 1080}) == 1080  # landscape
    assert _format_resolution({"width": 1078, "height": 1918}) == 1080  # near-miss snaps
    assert _format_resolution({"width": 576, "height": 1024}) == 576    # real value kept
    assert _format_resolution({}) == 0


def test_tiktok_low_res_source_is_not_labelled_1080p():
    tiers = _pick_video_tiers([fmt("a", 576, 1024), fmt("b", 540, 960, tbr=600)], _direct)
    assert [k for k, _ in tiers] == ["576p", "540p"]


def test_picks_h264_over_hevc_at_same_resolution_and_drops_watermark():
    formats = [
        fmt("hevc", 1080, 1920, vcodec="bytevc1", tbr=2500),
        fmt("avc", 1080, 1920, vcodec="avc1.640028", tbr=1800),
        fmt("download", 1080, 1920, tbr=3000, format_note="Direct video (with watermark)"),
    ]
    tiers = _pick_video_tiers(formats, _direct)
    assert len(tiers) == 1 and tiers[0][0] == "1080p" and tiers[0][1]["format_id"] == "avc"


def test_prefers_format_that_already_has_audio():
    formats = [fmt("v", 720, 1280, acodec="none", tbr=5000), fmt("c", 720, 1280, tbr=900)]
    assert _pick_video_tiers(formats, _direct)[0][1]["format_id"] == "c"


def test_facebook_sd_hd_sorted_best_first_and_audio_only_ignored():
    formats = [
        fmt("sd", 640, 360), fmt("hd", 1280, 720),
        {"format_id": "aud", "url": "https://cdn.example/a.m4a", "vcodec": "none", "acodec": "aac", "ext": "m4a"},
    ]
    assert [k for k, _ in _pick_video_tiers(formats, _direct)] == ["720p", "360p"]


def test_no_size_info_returns_nothing_so_caller_falls_back():
    f = fmt("x", None, None)
    f.pop("width"); f.pop("height")
    assert _pick_video_tiers([f], _direct) == []


def test_extract_endpoint_lists_real_tiers_for_tiktok():
    info = {
        "id": "1", "title": "t", "extractor_key": "TikTok", "duration": 10,
        "formats": [fmt("sd", 576, 1024), fmt("hd", 720, 1280)],
    }

    async def run():
        with patch.object(extractor.settings, "ENABLE_MOCK_EXTRACTOR", False), \
             patch.object(extractor, "_run_ytdlp_extract", return_value=info):
            return await extractor.extract_media_metadata("https://www.tiktok.com/@a/video/1", base_url="http://test")

    res = asyncio.run(run())
    video = [f.quality for f in res.availableFormats if f.isVideo]
    assert video == ["720p", "576p"]
    assert res.quality == "720p"
    assert res.availableFormats[-1].id == "audio"
