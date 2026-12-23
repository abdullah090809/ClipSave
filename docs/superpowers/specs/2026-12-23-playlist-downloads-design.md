# Playlist and collection downloads

**Goal:** paste a TikTok collection or YouTube playlist link, choose videos, and download them as a batch.

**Approach (chosen):** the server reads the list (`POST /v1/playlist`, yt-dlp). The app queues the chosen videos and looks up each download link when that video's turn comes, because links expire.

**Not chosen:**
- Looking up all links at the start: later links would expire, and 30 lookups a minute is the server limit.
- Reading lists on the phone: needs separate TikTok code that breaks often.

**Rules**
- At most 200 videos per list (`MAX_PLAYLIST_VIDEOS`). The app says when a list is longer.
- One quality per batch. A video without that quality gets the next best.
- Public and unlisted lists only. The server sends no cookies when it reads a list.
- YouTube Mixes and personal lists (Watch later, Liked videos) are not supported.
- Lookups are at least 2.5 seconds apart. Busy-server errors are tried 3 times.
- A failed video does not stop the batch. Retry gets a new link.
- Waiting videos continue when the app is opened again.
- A playlist shared with "download in background" is not downloaded: the person must choose videos in the app.
