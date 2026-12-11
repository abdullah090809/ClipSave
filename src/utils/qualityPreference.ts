import type {
  AppSettings,
  MediaFormatOption,
  PlatformQualitySettings,
  QualityPreference,
  QuickPlatform,
} from '../types';

/** Choices shown in Settings, best first. */
export const QUALITY_CHOICES: { id: QualityPreference; label: string }[] = [
  { id: 'best', label: 'Best' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: '480p', label: '480p' },
  { id: '360p', label: '360p' },
  { id: 'audio', label: 'Audio (MP3)' },
];

export const QUICK_PLATFORMS: { id: QuickPlatform; label: string }[] = [
  { id: 'youtube', label: 'YouTube' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'facebook', label: 'Facebook' },
];

const VALID_QUALITIES = new Set<string>(QUALITY_CHOICES.map((q) => q.id));

export function isQualityPreference(value: unknown): value is QualityPreference {
  return typeof value === 'string' && VALID_QUALITIES.has(value);
}

export function defaultPlatformQuality(quality: QualityPreference = '1080p'): PlatformQualitySettings {
  return { youtube: quality, tiktok: quality, instagram: quality, facebook: quality };
}

/**
 * "1080p" -> 1080, "1080p60" -> 1080 (YouTube's high-frame-rate options). Anything that is not a
 * resolution ("audio", "best") -> 0.
 */
export function qualityHeight(quality: string | undefined | null): number {
  const m = /^(\d{2,4})p(?:\d{2,3})?$/i.exec((quality ?? '').trim());
  return m ? parseInt(m[1] as string, 10) : 0;
}

/** The quality setting for a platform. Unknown platforms use the old single "default quality". */
export function preferredQualityFor(
  settings: Pick<AppSettings, 'platformQuality' | 'defaultQuality'>,
  platform: string | undefined | null,
): string {
  const key = (platform ?? '').toLowerCase() as QuickPlatform;
  const perPlatform = settings.platformQuality?.[key];
  if (perPlatform) return perPlatform;
  return settings.defaultQuality || '1080p';
}

/**
 * Picks which of a video's formats to download for a preference.
 *  - a number (e.g. "1080p"): the highest quality at or below it. If the video has nothing that
 *    low, the closest one above it.
 *  - "best": the highest quality available.
 *  - "audio": the audio-only format. If there is none, the best video.
 * Returns null only when there are no formats at all.
 */
export function pickFormatForPreference(
  formats: MediaFormatOption[] | undefined | null,
  preferred: string | undefined | null,
): MediaFormatOption | null {
  const all = formats ?? [];
  if (all.length === 0) return null;

  const audio = all.filter((f) => !f.isVideo);
  const video = all.filter((f) => f.isVideo);
  const pref = (preferred || 'best').trim().toLowerCase();

  if (pref === 'audio') return audio[0] ?? video[0] ?? null;
  if (video.length === 0) return audio[0] ?? null;

  // Highest first. Formats with no known height ("Best available") go last.
  const byHeight = [...video].sort(
    (a, b) => qualityHeight(b.quality || b.id) - qualityHeight(a.quality || a.id),
  );
  const heightOf = (f: MediaFormatOption) => qualityHeight(f.quality || f.id);
  const known = byHeight.filter((f) => heightOf(f) > 0);
  if (known.length === 0) return byHeight[0] ?? null;

  const wanted = qualityHeight(pref);
  if (pref === 'best' || wanted === 0) return known[0] ?? null;

  const atOrBelow = known.find((f) => heightOf(f) <= wanted);
  if (atOrBelow) return atOrBelow;
  // Everything is higher than asked for: take the lowest of them (the closest above).
  return known[known.length - 1] ?? null;
}
