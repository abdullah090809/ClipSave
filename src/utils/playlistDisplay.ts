import { PlaylistVideo } from '../types';

/** TikTok captions are often mostly hashtags. Shows the words, or the hashtags if there is nothing else. */
export function displayTitle(title: string): string {
  const words = title.replace(/#[^\s#]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /[\p{L}\p{N}]/u.test(words) ? words : title.trim();
}

/** "1 h 12 min" for all videos together, or '' when no lengths are known. */
export function totalDurationLabel(videos: Pick<PlaylistVideo, 'durationSeconds'>[]): string {
  const seconds = videos.reduce((sum, v) => sum + (v.durationSeconds || 0), 0);
  if (seconds <= 0) return '';
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  if (hours === 0) return `${minutes} min`;
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}
