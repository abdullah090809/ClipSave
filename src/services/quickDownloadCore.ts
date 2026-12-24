import type { AppSettings, DownloadJob, ResolvedMedia } from '../types';
import type { UrlValidationResult } from '../utils/urlValidator';
import { detectPlaylist } from '../utils/urlValidator';
import { pickFormatForPreference, preferredQualityFor } from '../utils/qualityPreference';

/**
 * The "share a link to ClipSave and it downloads by itself" flow, with everything it touches passed
 * in. quickDownload.ts connects it to the real app; the tests connect it to fakes.
 */
export interface QuickDownloadDeps {
  extractUrl(text: string | null | undefined): string | null;
  validateUrl(url: string): UrlValidationResult;
  getSettings(): Promise<AppSettings>;
  /** Wakes the sleeping backend. Not awaited: resolving waits for it anyway. */
  warmBackend(): Promise<unknown>;
  resolve(url: string, onStatus?: (status: string) => void): Promise<ResolvedMedia>;
  /** Checks only. There is no screen to ask on, so this must never show a permission prompt. */
  hasGalleryPermission(): Promise<boolean>;
  startDownload(media: ResolvedMedia): Promise<string>;
  /** Resolves when the job completes, fails, is stopped, or the wait times out. */
  waitForJob(jobId: string): Promise<Pick<DownloadJob, 'state' | 'errorMessage' | 'statusMessage'> | null>;
  notifyFailure(message: string): Promise<void>;
  /** Queues every video of a collection or playlist. Returns how many were added. */
  downloadList?(url: string, quality: string): Promise<number>;
  notifyListStarted?(count: number): Promise<void>;
  /** Keeps a link whose lookup failed for a temporary reason, to try again later. */
  queueForRetry?(url: string, platform: ResolvedMedia['platform'], quality: string): Promise<void>;
}

export type QuickDownloadFailure =
  | 'no_link'
  | 'unsupported'
  | 'resolve_failed'
  | 'permission'
  | 'start_failed'
  | 'download_failed'
  | 'stopped';

export type QuickDownloadResult =
  | { ok: true; jobId: string; quality: string | undefined }
  | { ok: true; listCount: number }
  | { ok: false; reason: QuickDownloadFailure; message: string };

export async function runQuickDownload(
  sharedText: string | null | undefined,
  deps: QuickDownloadDeps,
): Promise<QuickDownloadResult> {
  const fail = async (reason: QuickDownloadFailure, message: string): Promise<QuickDownloadResult> => {
    if (reason !== 'stopped') {
      await deps.notifyFailure(message).catch(() => {});
    }
    return { ok: false, reason, message };
  };

  const url = deps.extractUrl(sharedText);
  if (!url) return fail('no_link', 'No video link was found in what you shared.');

  // A collection or playlist: there is no screen to choose videos on, so take all of them.
  const downloadWholeList = async (
    listUrl: string,
    platform: ResolvedMedia['platform']
  ): Promise<QuickDownloadResult> => {
    if (!deps.downloadList) return fail('unsupported', 'Open ClipSave and paste this list there.');
    const settings = await deps.getSettings();
    if (settings.saveToGallery && !(await deps.hasGalleryPermission().catch(() => false))) {
      return fail('permission', 'Open ClipSave once and allow access to your gallery, then share the link again.');
    }
    deps.warmBackend().catch(() => {});
    try {
      const count = await deps.downloadList(listUrl, preferredQualityFor(settings, platform));
      await deps.notifyListStarted?.(count).catch(() => {});
      return { ok: true, listCount: count };
    } catch (err) {
      const message = (err as { message?: string } | null)?.message;
      return fail('resolve_failed', message || 'Could not open this list. Make sure it is public.');
    }
  };

  const list = detectPlaylist(url);
  if (list && !list.hasVideo) return downloadWholeList(list.url, list.platform);

  const validation = deps.validateUrl(url);
  if (!validation.isValid || !validation.normalizedUrl) {
    return fail('unsupported', validation.errorMessage || 'This link is not a supported video link.');
  }

  const settings = await deps.getSettings();

  // Start waking the server now; resolving below waits for it if it is still starting.
  deps.warmBackend().catch(() => {});

  let media: ResolvedMedia;
  try {
    media = await deps.resolve(validation.normalizedUrl);
  } catch (err) {
    const { code, message, isRetryable } = (err ?? {}) as {
      code?: string;
      message?: string;
      isRetryable?: boolean;
    };
    // A short link gives nothing away; the server says when it leads to a collection.
    if (code === 'IS_PLAYLIST') {
      return downloadWholeList(validation.normalizedUrl, validation.platform as ResolvedMedia['platform']);
    }
    if (isRetryable && deps.queueForRetry) {
      const platform = validation.platform as ResolvedMedia['platform'];
      await deps.queueForRetry(validation.normalizedUrl, platform, preferredQualityFor(settings, platform));
      const later = 'Could not get this video yet. ClipSave will keep trying.';
      await deps.notifyFailure(later).catch(() => {});
      return { ok: false, reason: 'resolve_failed', message: later };
    }
    return fail('resolve_failed', message || 'Could not get this video. Make sure it is public and try again.');
  }

  const platform = media.platform || validation.platform;
  const wanted = preferredQualityFor(settings, platform);
  const format = pickFormatForPreference(media.availableFormats, wanted);
  const target: ResolvedMedia = format
    ? {
        ...media,
        id: `${media.id}_${format.id}`,
        mediaUrl: format.mediaUrl,
        audioUrl: format.audioUrl,
        format: format.extension,
        quality: format.quality,
        estimatedSizeBytes: format.estimatedSizeBytes ?? media.estimatedSizeBytes,
      }
    : media;

  if (settings.saveToGallery && !(await deps.hasGalleryPermission().catch(() => false))) {
    return fail('permission', 'Open ClipSave once and allow access to your gallery, then share the link again.');
  }

  let jobId: string;
  try {
    jobId = await deps.startDownload(target);
  } catch (err) {
    const message = (err as { message?: string } | null)?.message;
    return fail('start_failed', message || 'Could not start the download.');
  }

  const finished = await deps.waitForJob(jobId);
  if (finished?.state === 'COMPLETED') return { ok: true, jobId, quality: target.quality };
  if (finished?.state === 'CANCELLED' || finished?.state === 'PAUSED') {
    return fail('stopped', 'The download was stopped.');
  }
  if (finished?.state === 'FAILED') {
    return fail('download_failed', finished.errorMessage || finished.statusMessage || 'The download failed.');
  }
  // Timed out while still running: the download carries on and reports through its own notification.
  return { ok: true, jobId, quality: target.quality };
}
