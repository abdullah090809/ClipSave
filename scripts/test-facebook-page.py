# Usage (from the repo root):  python scripts\test-facebook-page.py "https://www.facebook.com/share/XXXX/"
# Fetches the Facebook page the way a logged-out browser would and reports what Facebook sends back:
# a login wall, "not available", or a page that really contains video links. Nothing is saved.
import re
import sys
import urllib.request

DESKTOP = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
           "Chrome/130.0.0.0 Safari/537.36")
MOBILE = ("Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) "
          "Chrome/130.0.0.0 Mobile Safari/537.36")

MARKERS = {
    "playable_url": "has video link (playable_url)",
    "browser_native_hd_url": "has HD video link",
    "browser_native_sd_url": "has SD video link",
    "hd_src": "has hd_src",
    "sd_src": "has sd_src",
    'id="login_form"': "LOGIN FORM on the page",
    "You must log in": "says: you must log in",
    "isn't available": "says: not available",
    "This content isn": "says: this content is not available",
    "checkpoint": "checkpoint / verification page",
}


def get(url, ua):
    req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept-Language": "en-US,en;q=0.9"})
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return r.status, r.geturl(), r.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, url, e.read().decode("utf-8", "replace") if e.fp else ""
    except Exception as e:  # noqa: BLE001
        return 0, url, f"ERROR {e}"


def report(label, url, ua):
    status, final, body = get(url, ua)
    title = re.search(r"<title[^>]*>(.*?)</title>", body, re.S | re.I)
    print(f"\n[{label}] HTTP {status}, {len(body)//1024} KB")
    print(f"  final URL: {final[:110]}")
    print(f"  title: {(title.group(1).strip()[:90] if title else '(none)')}")
    found = [text for key, text in MARKERS.items() if key in body]
    print("  found: " + ("; ".join(found) if found else "none of the video or login markers"))
    return final, found


def main():
    if len(sys.argv) < 2:
        print('Usage: python scripts\\test-facebook-page.py "<facebook link>"')
        return
    status, final, _ = get(sys.argv[1], DESKTOP)
    print("Link opens at:", final[:130])
    m = re.search(r"/videos/(\d+)", final) or re.search(r"[?&]v=(\d+)", final) or re.search(r"/reel/(\d+)", final)
    owner = re.search(r"facebook\.com/(\d+)/videos", final)
    if not m:
        print("Could not find a video ID in that link.")
        return
    vid = m.group(1)
    print("Video ID:", vid)
    tests = [
        ("desktop, watch page", f"https://www.facebook.com/watch/?v={vid}", DESKTOP),
        ("mobile, watch page", f"https://m.facebook.com/watch/?v={vid}&_rdr", MOBILE),
        ("mobile, basic", f"https://mbasic.facebook.com/video.php?v={vid}", MOBILE),
    ]
    if owner:
        tests.insert(0, ("desktop, owner page", f"https://www.facebook.com/{owner.group(1)}/videos/{vid}/", DESKTOP))
    results = [report(*t) for t in tests]
    print("\nSUMMARY")
    any_video = any(any("video link" in f or "src" in f for f in found) for _, found in results)
    any_login = any(any("LOGIN" in f or "log in" in f for f in found) for _, found in results)
    any_na = any(any("not available" in f for f in found) for _, found in results)
    if any_video:
        print("  Facebook DOES send video links without a login -> yt-dlp could read this with a fix. Send me this output.")
    elif any_login or any_na:
        print("  Facebook sends a login wall / 'not available' page -> the video is not public. It cannot be downloaded.")
    else:
        print("  No video links and no clear login message -> send me this whole output.")


main()
