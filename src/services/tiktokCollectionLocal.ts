import { PlaylistVideo, ResolvedPlaylist } from '../types';
import { detectPlaylist } from '../utils/urlValidator';

/**
 * Reads a TikTok collection from the phone. Used only when the server could not: TikTok sometimes
 * ignores servers, but answers a phone on a normal connection.
 */
const PAGE_SIZE = 30;
const MAX_VIDEOS = 200;
const TIMEOUT_MS = 12000;

async function get(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, { headers: { Referer: 'https://www.tiktok.com/' }, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function toVideo(item: any): PlaylistVideo | null {
  const username = item?.author?.uniqueId;
  if (!item?.id || !username) return null;
  return {
    id: String(item.id),
    url: `https://www.tiktok.com/@${username}/video/${item.id}`,
    title: String(item.desc || '').trim() || 'Untitled video',
    author: item.author.nickname || username,
    authorUsername: username,
    durationSeconds: item.video?.duration || undefined,
    thumbnailUrl: item.video?.zoomCover?.['480'] || item.video?.cover || undefined,
  };
}

export async function readTikTokCollectionOnDevice(url: string): Promise<ResolvedPlaylist> {
  // A short link redirects to the collection; the final address is on the response.
  const link = detectPlaylist(url) ?? detectPlaylist((await get(url)).url);
  const match = link?.platform === 'tiktok' ? /\/collection\/([^/]+)-(\d+)\/?$/.exec(link.url) : null;
  if (!link || !match) throw new Error('Not a TikTok collection');
  const [, name, collectionId] = match as unknown as [string, string, string];

  const videos = new Map<string, PlaylistVideo>();
  let hasMore = true;
  for (let cursor = 0; hasMore && videos.size <= MAX_VIDEOS && cursor <= MAX_VIDEOS * 2; cursor += PAGE_SIZE) {
    const response = await get(
      `https://www.tiktok.com/api/collection/item_list/?aid=1988&collectionId=${collectionId}&count=${PAGE_SIZE}&cursor=${cursor}&sourceType=113`
    );
    const page = await response.json();
    for (const item of page?.itemList ?? []) {
      const video = toVideo(item);
      if (video) videos.set(video.id, video);
    }
    hasMore = !!page?.hasMore;
  }
  if (videos.size === 0) throw new Error('No videos found');

  let title = name;
  try {
    title = decodeURIComponent(name);
  } catch {
    // keep the name as it is in the link
  }
  return {
    id: collectionId,
    sourceUrl: url,
    platform: 'tiktok',
    title,
    videos: [...videos.values()].slice(0, MAX_VIDEOS),
    unavailableCount: 0,
    truncated: videos.size > MAX_VIDEOS || hasMore,
    maxVideos: MAX_VIDEOS,
  };
}
