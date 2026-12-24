import { AppState, AppStateStatus } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { DownloadJob, PlaylistVideo, ResolvedMedia, ResolveError } from '../types';
import {
  addJobToQueue,
  addJobsToQueue,
  updateJobInQueue,
  removeJobFromQueue,
  getQueue,
} from '../storage/queueStore';
import { addHistoryItem } from '../storage/historyStore';
import { getSettings } from '../storage/settingsStore';
import { sanitizeFilename } from '../utils/filenameSanitizer';
import { createSpeedTracker } from '../utils/speedTracker';
import {
  ensureTempDirectory,
  saveCompletedMedia,
  ensureMediaLibraryPermissions,
  DOWNLOADS_TEMP_DIR,
} from './mediaManager';
import {
  notifyDownloadStarted,
  notifyDownloadProgress,
  notifyDownloadCompleted,
  dismissDownloadNotification,
  requestNotificationPermissions,
  keepAwakeForBatch,
} from './notificationManager';
import { formatBytes, formatSpeed } from '../utils/formatters';
import { pickFormatForPreference } from '../utils/qualityPreference';
import { resolveMediaUrl, fetchPlaylist } from './apiClient';

const activeDownloadSessions = new Map<string, FileSystem.DownloadResumable>();

/**
 * Jobs that took a download slot but may not have a session yet, for example while their link is
 * being looked up. Without this, several jobs could start in the same free slot.
 */
const claimedSlots = new Set<string>();

/** Slots in use. A paused download gives its slot to the next one waiting. */
function usedSlots(exceptJobId?: string): number {
  const ids = new Set(claimedSlots);
  if (activeDownloadSessions.size > 0) {
    const paused = new Set(getQueue().filter((j) => j.state === 'PAUSED').map((j) => j.id));
    for (const id of activeDownloadSessions.keys()) {
      if (!paused.has(id)) ids.add(id);
    }
  }
  if (exceptJobId) ids.delete(exceptJobId);
  return ids.size;
}

/** Holds a slot while `work` runs, then lets the next waiting job start. */
function runInSlot(jobId: string, work: () => Promise<void>): void {
  claimedSlots.add(jobId);
  work()
    .catch(() => {})
    .finally(() => {
      claimedSlots.delete(jobId);
      processNextQueuedJob().catch(() => {});
    });
}

/**
 * Determines whether a given job supports HTTP Range resumable streaming.
 * Direct CDN streams (TikTok, Instagram, Facebook) and progressive audio streams
 * support HTTP 206 Partial Content byte ranges.
 *
 * YouTube video streams are composite (video + audio remuxed by the backend). While the
 * backend is still remuxing, it computes Range lengths from an ESTIMATED file size, so a
 * resume can promise more/fewer bytes than the real file and the connection dies with
 * "peer closed connection without sending complete message body". The next retry then gets
 * HTTP 416 and wipes a file that was actually complete. Until the backend serves exact
 * ranges, YouTube video restarts from byte 0 (cheap: the backend serves it from its cache).
 */
export function isResumeSupported(job: Pick<DownloadJob, 'media'>): boolean {
  if (job.media.platform === 'youtube' && job.media.format !== 'mp3') {
    // Streams fetched directly from YouTube on the phone are written piece by piece, in order, so they
    // can continue from the bytes already on disk. Anything that went through the old backend cannot.
    return /googlevideo\.com/i.test(String(job.media.mediaUrl ?? ''));
  }
  return true;
}

/** Part files an on-device YouTube download can leave behind (single file, or HD video + audio). */
function youTubePartPaths(tempPath: string): string[] {
  return [tempPath, `${tempPath}.video`, `${tempPath}.audio`];
}

async function deleteYouTubeParts(tempPath: string): Promise<void> {
  for (const path of youTubePartPaths(tempPath)) {
    try {
      await FileSystem.deleteAsync(path, { idempotent: true });
    } catch {
      // Ignore
    }
  }
}

/** Bytes already saved by an earlier attempt, across all part files. */
async function youTubePreservedBytes(tempPath: string): Promise<number> {
  let sum = 0;
  for (const path of youTubePartPaths(tempPath)) {
    try {
      const info = await FileSystem.getInfoAsync(path);
      if (info.exists && !info.isDirectory && info.size > 0) sum += info.size;
    } catch {
      // Ignore
    }
  }
  return sum;
}

/** Old stream links expire after a few hours, so a resumed download asks for fresh ones first. */
async function freshYouTubeUrl(jobId: string, part: 'video' | 'audio', fallback: string): Promise<string> {
  try {
    const fresh = await makeYouTubeUrlRefresher(jobId, part)();
    return fresh || fallback;
  } catch {
    return fallback;
  }
}

export function getActiveDownloadSessionsCount(): number {
  return activeDownloadSessions.size;
}

export function _resetActiveSessionsForTesting(): void {
  activeDownloadSessions.clear();
  claimedSlots.clear();
  nextLookupAt = 0;
}

/** The job that has waited longest. Of jobs added at the same moment, the one lowest in the list. */
function nextWaitingJob(): DownloadJob | undefined {
  let next: DownloadJob | undefined;
  for (const job of getQueue()) {
    if (job.state !== 'QUEUED' || claimedSlots.has(job.id)) continue;
    if (job.retryAt && job.retryAt > Date.now()) continue;
    if (!next || job.createdAt <= next.createdAt) next = job;
  }
  return next;
}

export async function processNextQueuedJob(): Promise<void> {
  const settings = await getSettings();
  const maxConcurrency = Math.max(1, settings.maxConcurrentDownloads || 2);

  // Fill every free slot: after adding a playlist there can be more than one.
  while (usedSlots() < maxConcurrency) {
    const nextJob = nextWaitingJob();
    if (!nextJob) {
      if (usedSlots() === 0) keepAwakeForBatch(false);
      return;
    }
    if (nextJob.media.batchQuality) keepAwakeForBatch(true);
    runInSlot(nextJob.id, () => runWaitingJob(nextJob));
  }
}

async function runWaitingJob(waiting: DownloadJob): Promise<void> {
  let job = waiting;
  if (job.media.needsResolve) {
    updateJobInQueue(job.id, { state: 'RESOLVING', statusMessage: 'Getting download link...' });
    const ready = await lookUpDownloadLink(job.id);
    if (!ready) return;
    job = ready;
  }

  const safeName = sanitizeFilename(
    job.media.title,
    `ClipSave_${job.media.platform || 'media'}`,
    job.media.format || 'mp4'
  );
  const tempPath = job.tempFilePath || `${DOWNLOADS_TEMP_DIR}${job.id}.tmp`;
  const canResume = isResumeSupported(job) && job.bytesDownloaded > 0;

  updateJobInQueue(job.id, {
    state: 'DOWNLOADING',
    statusMessage: canResume ? 'Resuming media download...' : 'Connecting to media server...',
  });

  await executeDownloadStream(job.id, job.media.mediaUrl, tempPath, safeName, canResume);
}

/** How long to wait before each automatic retry of a failed job. */
export const RETRY_DELAYS_MS = [30_000, 2 * 60_000, 5 * 60_000, 10 * 60_000, 30 * 60_000];

/**
 * Records a failed download. If waiting could help, the job goes back in line with a time to try
 * again (saved with the queue, so it survives the app being closed). Otherwise it is marked failed.
 */
function failJob(jobId: string, updates: Partial<DownloadJob>, permanent: boolean = false): void {
  const job = getQueue().find((j) => j.id === jobId);
  if (!job) return;
  const used = job.autoRetries ?? 0;
  const delay = RETRY_DELAYS_MS[used];
  if (permanent || !updates.isRetryable || delay === undefined) {
    updateJobInQueue(jobId, { ...updates, state: 'FAILED', retryAt: undefined });
    return;
  }
  // On-device YouTube parts stay good; anything else starts again with a fresh link.
  const bytes = updates.bytesDownloaded ?? job.bytesDownloaded;
  const continues = job.media.platform === 'youtube' && isResumeSupported(job) && bytes > 0;
  updateJobInQueue(jobId, {
    ...updates,
    state: 'QUEUED',
    media: continues ? job.media : { ...job.media, needsResolve: true },
    bytesDownloaded: continues ? bytes : 0,
    supportsResume: continues,
    speedBytesPerSecond: 0,
    autoRetries: used + 1,
    retryAt: Date.now() + delay,
    statusMessage: `Failed. Trying again automatically (${used + 1} of ${RETRY_DELAYS_MS.length})...`,
  });
}

/**
 * Queues a shared link whose first lookup failed, so it is retried like any other download
 * instead of being lost.
 */
export async function queueLinkForRetry(
  url: string,
  platform: ResolvedMedia['platform'],
  quality: string,
  shareId?: string
): Promise<void> {
  await ensureTempDirectory();
  const id = `job_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const now = new Date().toISOString();
  addJobToQueue({
    id,
    sourceUrl: url,
    media: {
      id,
      sourceUrl: url,
      platform,
      title: 'Shared video',
      author: 'Unknown creator',
      mediaUrl: '',
      format: quality === 'audio' ? 'mp3' : 'mp4',
      quality,
      isCleanSourceVerified: false,
      needsResolve: true,
    },
    state: 'QUEUED',
    bytesDownloaded: 0,
    statusMessage: 'Could not get the link yet. Trying again automatically...',
    retryCount: 0,
    autoRetries: 1,
    retryAt: Date.now() + (RETRY_DELAYS_MS[0] as number),
    supportsResume: false,
    shareId,
    tempFilePath: `${DOWNLOADS_TEMP_DIR}${id}.tmp`,
    createdAt: now,
    updatedAt: now,
  });
}

/** Continues jobs that were still waiting when the app was closed. */
export async function resumeWaitingDownloads(): Promise<void> {
  if (!nextWaitingJob()) return;
  await ensureTempDirectory();
  await processNextQueuedJob();
}

/** The server allows 30 lookups a minute per person, so a batch stays below that. */
const LOOKUP_SPACING_MS = 2500;
const LOOKUP_ATTEMPTS = 3;
const LOOKUP_RETRY_WAIT_MS = 20000;
let nextLookupAt = 0;

/**
 * Looks up the download link of a playlist job, right before it downloads.
 * Returns null when the job must not go on: it failed, or was paused or removed meanwhile.
 */
async function lookUpDownloadLink(jobId: string): Promise<DownloadJob | null> {
  const current = () => getQueue().find((j) => j.id === jobId && j.state === 'RESOLVING') ?? null;
  const waitWhileCurrent = async (ms: number) => {
    const until = Date.now() + ms;
    while (current() && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(500, until - Date.now())));
    }
  };

  for (let attempt = 1; ; attempt++) {
    const startAt = Math.max(Date.now(), nextLookupAt);
    nextLookupAt = startAt + LOOKUP_SPACING_MS;
    if (startAt > Date.now()) await waitWhileCurrent(startAt - Date.now());

    const job = current();
    if (!job) return null;

    try {
      const found = await resolveMediaUrl(job.media.sourceUrl);
      if (!current()) return null;
      const wanted =
        job.media.batchQuality ?? (/^(mp3|m4a)$/i.test(job.media.format) ? 'audio' : job.media.quality);
      const format = pickFormatForPreference(found.availableFormats, wanted);
      const media: ResolvedMedia = {
        ...found,
        ...(format
          ? {
              id: `${found.id}_${format.id}`,
              mediaUrl: format.mediaUrl,
              audioUrl: format.audioUrl,
              format: format.extension,
              quality: format.quality,
              estimatedSizeBytes: format.estimatedSizeBytes ?? found.estimatedSizeBytes,
            }
          : {}),
        thumbnailUrl: found.thumbnailUrl ?? job.media.thumbnailUrl,
        // Only needed to choose the quality. Up to 200 jobs are saved, so keep them small.
        availableFormats: undefined,
        batchQuality: job.media.batchQuality,
      };
      updateJobInQueue(jobId, {
        media,
        totalBytes: media.estimatedSizeBytes,
        supportsResume: isResumeSupported({ media }),
      });
      return current();
    } catch (error) {
      if (!current()) return null;
      let err = error as Partial<ResolveError> | null;
      if (err?.code === 'IS_PLAYLIST') {
        try {
          await queueWholeList(job.media.sourceUrl, job.media.quality || '1080p', job.shareId);
          removeJobFromQueue(jobId);
          return null;
        } catch (listError) {
          err = listError as Partial<ResolveError>;
        }
      }
      if (err?.isRetryable && attempt < LOOKUP_ATTEMPTS) {
        updateJobInQueue(jobId, { statusMessage: 'Could not get the link yet. Trying again soon...' });
        await waitWhileCurrent(LOOKUP_RETRY_WAIT_MS * attempt);
        continue;
      }
      failJob(
        jobId,
        {
          statusMessage: 'Could not get this video',
          errorMessage: err?.message || 'This video could not be opened. It may be private or deleted.',
          isRetryable: true,
        },
        err?.isRetryable === false
      );
      return null;
    }
  }
}

/**
 * Queues videos from a playlist or collection. They download in list order, as many at a time as
 * the settings allow. Returns the number of videos added.
 */
export async function startBatchDownload(
  videos: PlaylistVideo[],
  platform: 'tiktok' | 'youtube',
  quality: string,
  shareId?: string
): Promise<number> {
  if (videos.length === 0) return 0;
  await ensureTempDirectory();
  requestNotificationPermissions().catch(() => {});

  const now = Date.now();
  const batchId = `${now}_${Math.random().toString(36).substring(2, 7)}`;
  const jobs = videos.map((video, index): DownloadJob => {
    const id = `job_${batchId}_${index}`;
    // One millisecond apart, so the first video in the list is also the first to download.
    const createdAt = new Date(now + index).toISOString();
    return {
      id,
      sourceUrl: video.url,
      media: {
        id: video.id,
        sourceUrl: video.url,
        platform,
        title: video.title,
        author: video.author,
        authorUsername: video.authorUsername,
        durationSeconds: video.durationSeconds,
        thumbnailUrl: video.thumbnailUrl,
        mediaUrl: '',
        format: quality === 'audio' ? 'mp3' : 'mp4',
        quality,
        isCleanSourceVerified: false,
        batchQuality: quality,
        needsResolve: true,
      },
      state: 'QUEUED',
      bytesDownloaded: 0,
      statusMessage: 'Waiting in queue...',
      retryCount: 0,
      supportsResume: false,
      shareId,
      tempFilePath: `${DOWNLOADS_TEMP_DIR}${id}.tmp`,
      createdAt,
      updatedAt: createdAt,
    };
  });

  addJobsToQueue(jobs);
  await processNextQueuedJob();
  return jobs.length;
}

/** Reads a shared collection or playlist and queues every video in it. */
export async function queueWholeList(url: string, quality: string, shareId?: string): Promise<number> {
  const list = await fetchPlaylist(url);
  return startBatchDownload(list.videos, list.platform, quality, shareId);
}

export async function startDownload(media: ResolvedMedia, shareId?: string): Promise<string> {
  await ensureTempDirectory();
  // Request media library and notification permissions upfront while user gesture is active
  await ensureMediaLibraryPermissions().catch(() => {});
  requestNotificationPermissions().catch(() => {});

  const settings = await getSettings();
  const maxConcurrency = Math.max(1, settings.maxConcurrentDownloads || 2);
  const isSlotAvailable = usedSlots() < maxConcurrency;

  const jobId = `job_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const safeName = sanitizeFilename(
    media.title,
    `ClipSave_${media.platform || 'media'}`,
    media.format || 'mp4'
  );
  const tempPath = `${DOWNLOADS_TEMP_DIR}${jobId}.tmp`;
  const canResume = isResumeSupported({ media });

  const newJob: DownloadJob = {
    id: jobId,
    sourceUrl: media.sourceUrl,
    media,
    state: isSlotAvailable ? 'DOWNLOADING' : 'QUEUED',
    bytesDownloaded: 0,
    totalBytes: media.estimatedSizeBytes ?? undefined,
    statusMessage: isSlotAvailable ? 'Connecting to media server...' : 'Waiting in queue...',
    retryCount: 0,
    supportsResume: canResume,
    shareId,
    tempFilePath: tempPath,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  addJobToQueue(newJob);

  if (isSlotAvailable) {
    runInSlot(jobId, () => executeDownloadStream(jobId, media.mediaUrl, tempPath, safeName, false));
  }
  return jobId;
}

async function finalizeSuccessfulDownload(
  jobId: string,
  tempPath: string,
  safeFilename: string
) {
  activeDownloadSessions.delete(jobId);
  autoRetryCounts.delete(jobId);

  updateJobInQueue(jobId, {
    state: 'FINALIZING',
    statusMessage: 'Saving media to gallery...',
    speedBytesPerSecond: 0,
  });

  const saveResult = await saveCompletedMedia(tempPath, safeFilename, true);

  if (!saveResult.success) {
    dismissDownloadNotification(jobId).catch(() => {});
    updateJobInQueue(jobId, {
      state: 'FAILED',
      statusMessage: 'Save error',
      errorMessage: saveResult.message || 'Could not commit file to storage.',
      isRetryable: false,
    });
    return;
  }

  // Record in history
  const queue = getQueue();
  const currentJob = queue.find((j) => j.id === jobId);

  if (currentJob) {
    await addHistoryItem({
      id: `hist_${jobId}`,
      sourceUrl: currentJob.sourceUrl,
      platform: (currentJob.media.platform as any) || 'generic',
      format: currentJob.media.format,
      quality: currentJob.media.quality,
      title: currentJob.media.title,
      author: currentJob.media.author,
      thumbnailUrl: currentJob.media.thumbnailUrl ?? undefined,
      fileUri: saveResult.finalUri,
      fileSizeBytes: currentJob.bytesDownloaded,
      durationSeconds: currentJob.media.durationSeconds ?? undefined,
      savedAt: new Date().toISOString(),
      fileExists: true,
    });
  }

  if (currentJob?.media.batchQuality) {
    // One notification at the end of a playlist, not one per video.
    dismissDownloadNotification(jobId).catch(() => {});
    const moreToCome = getQueue().some(
      (j) => j.id !== jobId && j.media.batchQuality && ['QUEUED', 'RESOLVING', 'DOWNLOADING', 'FINALIZING'].includes(j.state)
    );
    if (!moreToCome) notifyDownloadCompleted(jobId, 'Your list of videos').catch(() => {});
  } else {
    notifyDownloadCompleted(jobId, currentJob?.media.title || safeFilename).catch(() => {});
  }

  updateJobInQueue(jobId, {
    state: 'COMPLETED',
    statusMessage: saveResult.savedToGallery ? 'Saved to Gallery' : 'Saved to App Storage',
    finalFileUri: saveResult.finalUri,
    speedBytesPerSecond: 0,
  });

  processNextQueuedJob().catch(() => {});
}

/**
 * YouTube sometimes refuses pieces for about a minute after a burst of downloading. The chunked
 * downloader waits and retries; these two helpers keep the user informed and fetch a fresh stream
 * URL (same quality) when the old one may have gone stale.
 */
function youTubeWaitNotice(jobId: string) {
  return ({ waitedMs }: { waitedMs: number; status: number }) => {
    const secs = Math.round(waitedMs / 1000);
    updateJobInQueue(jobId, {
      statusMessage:
        secs < 5
          ? 'YouTube paused the download. Resuming automatically...'
          : `YouTube paused the download. Still waiting (${secs}s)...`,
      speedBytesPerSecond: 0,
    });
  };
}

function makeYouTubeUrlRefresher(jobId: string, part: 'video' | 'audio') {
  return async (): Promise<string | undefined> => {
    const job = getQueue().find((j) => j.id === jobId);
    if (!job) return undefined;
    const { resolveYouTubeOnDevice } = await import('./youtubeLocal');
    const fresh = await resolveYouTubeOnDevice(job.media.sourceUrl);
    const option = fresh.availableFormats?.find((f) => f.quality === job.media.quality);
    if (!option) return undefined;
    return part === 'audio' ? option.audioUrl ?? option.mediaUrl : option.mediaUrl;
  };
}

/**
 * Automatic retries. When an on-device YouTube download fails with something that may pass (a dropped
 * connection, YouTube refusing for longer than the built-in wait), the app waits a little and continues
 * from the bytes already saved, up to three times, before showing "Download failed".
 * Pressing Retry yourself starts the count again.
 */
export const AUTO_RETRY_LIMIT = 3;
const AUTO_RETRY_DELAY_MS = 8000;
const autoRetryCounts = new Map<string, number>();
const autoRetryPending = new Set<string>();

/** False for errors that waiting cannot fix: no storage space, or a link that is gone. */
export function isAutoRetryable(err: unknown): boolean {
  if (!err) return false;
  const e = err as { name?: string; message?: string };
  if (e.name === 'DownloadStoppedError') return false;
  const msg = String(e.message ?? '');
  if (/Not enough free storage/i.test(msg)) return false;
  if (/HTTP (400|404|410)\b/.test(msg)) return false;
  return true;
}

/** Returns true when an automatic retry was handled (so the caller must not mark the job as failed). */
async function scheduleAutoRetry(jobId: string, err: unknown): Promise<boolean> {
  if (!isAutoRetryable(err)) return false;
  const tries = autoRetryCounts.get(jobId) ?? 0;
  if (tries >= AUTO_RETRY_LIMIT) return false;
  autoRetryCounts.set(jobId, tries + 1);
  autoRetryPending.add(jobId);
  try {
    updateJobInQueue(jobId, {
      state: 'DOWNLOADING',
      statusMessage: `Connection problem. Retrying automatically (${tries + 1} of ${AUTO_RETRY_LIMIT})...`,
      speedBytesPerSecond: 0,
    });
    const waitMs = AUTO_RETRY_DELAY_MS * (tries + 1);
    for (let waited = 0; waited < waitMs; waited += 1000) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const state = getQueue().find((j) => j.id === jobId)?.state;
      // Paused, cancelled or removed while waiting: the user decided, so do nothing more.
      if (!state || state === 'CANCELLED' || state === 'PAUSED') return true;
    }
    await retryDownload(jobId, true);
  } finally {
    autoRetryPending.delete(jobId);
  }
  return true;
}

async function runYouTubeChunkedDownload(
  jobId: string,
  mediaUrl: string,
  tempPath: string,
  safeFilename: string,
  headers: Record<string, string>,
  estimatedTotal: number | undefined,
  onProgress: (data: FileSystem.DownloadProgressData) => void,
  isResume: boolean = false
): Promise<void> {
  let stopped = false;
  const stopper = {
    cancelAsync: async () => {
      stopped = true;
    },
    pauseAsync: async () => {
      stopped = true;
    },
  };
  activeDownloadSessions.set(jobId, stopper as unknown as FileSystem.DownloadResumable);

  const stoppedByUser = () => {
    const state = getQueue().find((j) => j.id === jobId)?.state;
    return stopped || state === 'CANCELLED' || state === 'PAUSED';
  };

  try {
    const { downloadYouTubeChunked } = await import('./youtubeChunkedDownload');
    const streamUrl = isResume ? await freshYouTubeUrl(jobId, 'video', mediaUrl) : mediaUrl;
    await downloadYouTubeChunked({
      url: streamUrl,
      headers,
      destUri: tempPath,
      totalBytes: estimatedTotal,
      resume: isResume,
      shouldStop: () => stopped,
      onWaiting: youTubeWaitNotice(jobId),
      refreshUrl: makeYouTubeUrlRefresher(jobId, 'video'),
      onProgress: (written, total) =>
        onProgress({
          totalBytesWritten: written,
          totalBytesExpectedToWrite: total ?? -1,
        } as FileSystem.DownloadProgressData),
    });
  } catch (err: any) {
    activeDownloadSessions.delete(jobId);
    dismissDownloadNotification(jobId).catch(() => {});
    if (stoppedByUser()) {
      return;
    }
    if (await scheduleAutoRetry(jobId, err)) {
      return;
    }
    // The bytes already saved are good, so keep them: Retry continues from there.
    failJob(
      jobId,
      {
        statusMessage: 'Download failed',
        errorMessage: err?.message || 'Download was interrupted. Please retry.',
        isRetryable: true,
        supportsResume: true,
      },
      !isAutoRetryable(err)
    );
    processNextQueuedJob().catch(() => {});
    return;
  }

  if (stoppedByUser()) {
    activeDownloadSessions.delete(jobId);
    return;
  }
  await finalizeSuccessfulDownload(jobId, tempPath, safeFilename);
}

/**
 * YouTube HD: downloads the video-only and audio-only streams in ranged pieces into two part
 * files, joins them into one MP4 with the native muxer (no re-encoding), then saves it.
 */
async function runYouTubeAdaptiveDownload(
  jobId: string,
  videoUrl: string,
  audioUrl: string,
  tempPath: string,
  safeFilename: string,
  headers: Record<string, string>,
  onProgress: (data: FileSystem.DownloadProgressData) => void,
  isResume: boolean = false
): Promise<void> {
  const videoPart = `${tempPath}.video`;
  const audioPart = `${tempPath}.audio`;
  let stopped = false;
  const stopper = {
    cancelAsync: async () => {
      stopped = true;
    },
    pauseAsync: async () => {
      stopped = true;
    },
  };
  activeDownloadSessions.set(jobId, stopper as unknown as FileSystem.DownloadResumable);

  const stoppedByUser = () => {
    const state = getQueue().find((j) => j.id === jobId)?.state;
    return stopped || state === 'CANCELLED' || state === 'PAUSED';
  };
  const removeParts = async () => {
    for (const path of [videoPart, audioPart]) {
      try {
        await FileSystem.deleteAsync(path, { idempotent: true });
      } catch {
        // Ignore
      }
    }
  };

  let phase: 'download' | 'join' = 'download';
  try {
    const { downloadYouTubeChunked, parseContentLengthParam } = await import('./youtubeChunkedDownload');
    if (isResume) {
      // The links saved with the job may have expired while it was paused.
      videoUrl = await freshYouTubeUrl(jobId, 'video', videoUrl);
      audioUrl = await freshYouTubeUrl(jobId, 'audio', audioUrl);
    }
    const videoTotal = parseContentLengthParam(videoUrl);
    const audioTotal = parseContentLengthParam(audioUrl);
    const grandTotal = videoTotal !== undefined && audioTotal !== undefined ? videoTotal + audioTotal : undefined;

    // The video, the audio and the joined file exist side by side for a moment.
    if (grandTotal !== undefined && typeof (FileSystem as any).getFreeDiskStorageAsync === 'function') {
      try {
        const free: number = await (FileSystem as any).getFreeDiskStorageAsync();
        const needed = Math.ceil(grandTotal * 2.1);
        if (Number.isFinite(free) && free > 0 && free < needed) {
          throw new Error(
            `Not enough free storage. This download needs about ${formatBytes(needed)} free while it is being joined (you have ${formatBytes(free)}). Free some space or pick a lower quality.`
          );
        }
      } catch (storageErr: any) {
        if (/Not enough free storage/.test(storageErr?.message || '')) throw storageErr;
        // Could not read free space: carry on.
      }
    }

    // On a resume the video part may already be mostly done. Count it from the start, so the bar
    // does not drop to the audio-only share while the audio part is checked and then jump back.
    let videoPreserved = 0;
    if (isResume) {
      try {
        const info = await FileSystem.getInfoAsync(videoPart);
        if (info.exists && !info.isDirectory && info.size > 0 && (videoTotal === undefined || info.size <= videoTotal)) {
          videoPreserved = info.size;
        }
      } catch {
        videoPreserved = 0;
      }
    }

    // Audio first: it is small (about 30 MB), and YouTube tends to start pausing us after a lot of
    // video has been fetched, so the audio should not be left for the end.
    const audioBytes = await downloadYouTubeChunked({
      url: audioUrl,
      headers,
      destUri: audioPart,
      totalBytes: audioTotal,
      resume: isResume,
      shouldStop: () => stopped,
      onWaiting: youTubeWaitNotice(jobId),
      refreshUrl: makeYouTubeUrlRefresher(jobId, 'audio'),
      onProgress: (written) =>
        onProgress({
          totalBytesWritten: written + videoPreserved,
          totalBytesExpectedToWrite: grandTotal ?? -1,
        } as FileSystem.DownloadProgressData),
    });
    await downloadYouTubeChunked({
      url: videoUrl,
      headers,
      destUri: videoPart,
      totalBytes: videoTotal,
      resume: isResume,
      shouldStop: () => stopped,
      onWaiting: youTubeWaitNotice(jobId),
      refreshUrl: makeYouTubeUrlRefresher(jobId, 'video'),
      onProgress: (written) =>
        onProgress({
          totalBytesWritten: audioBytes + written,
          totalBytesExpectedToWrite: grandTotal ?? -1,
        } as FileSystem.DownloadProgressData),
    });

    if (stoppedByUser()) {
      // Paused (keep the parts) or cancelled (cancelDownload deletes them).
      activeDownloadSessions.delete(jobId);
      return;
    }

    phase = 'join';
    updateJobInQueue(jobId, {
      state: 'FINALIZING',
      statusMessage: 'Joining video and sound...',
      speedBytesPerSecond: 0,
    });
    const { muxVideoAndAudio } = await import('./videoMuxer');
    await muxVideoAndAudio(videoPart, audioPart, tempPath);
    await removeParts();
  } catch (err: any) {
    activeDownloadSessions.delete(jobId);
    dismissDownloadNotification(jobId).catch(() => {});
    // Pause, cancel and download errors keep the part files so the download can continue;
    // only a failed join throws them away (cancel and remove delete them separately).
    if (phase === 'join') await removeParts();
    if (stoppedByUser()) {
      return;
    }
    if (phase === 'download' && (await scheduleAutoRetry(jobId, err))) {
      return;
    }
    try {
      await FileSystem.deleteAsync(tempPath, { idempotent: true });
    } catch {
      // Ignore
    }
    const detail = err?.message || 'Download was interrupted. Please retry.';
    failJob(
      jobId,
      {
        statusMessage: phase === 'join' ? 'Could not join video and sound' : 'Download failed',
        errorMessage: phase === 'join' ? `Could not join video and sound: ${detail}` : detail,
        isRetryable: true,
        supportsResume: phase === 'download',
        // A failed join threw the parts away, so the next try starts from zero.
        ...(phase === 'join' ? { bytesDownloaded: 0 } : {}),
      },
      phase === 'download' && !isAutoRetryable(err)
    );
    processNextQueuedJob().catch(() => {});
    return;
  }

  if (stoppedByUser()) {
    activeDownloadSessions.delete(jobId);
    return;
  }
  await finalizeSuccessfulDownload(jobId, tempPath, safeFilename);
}

async function executeDownloadStream(
  jobId: string,
  mediaUrl: string,
  tempPath: string,
  safeFilename: string,
  isResume: boolean = false
) {
  try {
    const currentJob = getQueue().find((j) => j.id === jobId);
    const canResume = currentJob ? isResumeSupported(currentJob) : false;

    const isYouTubeDirect =
      currentJob?.media.platform === 'youtube' && /googlevideo\.com/i.test(mediaUrl);

    let resumeOffset = 0;
    if (isResume && canResume) {
      try {
        if (isYouTubeDirect) {
          // HD downloads keep two part files, so count both.
          resumeOffset = await youTubePreservedBytes(tempPath);
        } else {
          const fileInfo = await FileSystem.getInfoAsync(tempPath);
          if (fileInfo.exists && !fileInfo.isDirectory && fileInfo.size > 0) {
            resumeOffset = fileInfo.size;
          }
        }
      } catch {
        resumeOffset = 0;
      }
    } else if (!isResume) {
      // Fresh download: clean any stale partial file from a previous aborted attempt
      try {
        await FileSystem.deleteAsync(tempPath, { idempotent: true });
      } catch {
        // Ignore
      }
    }

    updateJobInQueue(jobId, {
      state: 'DOWNLOADING',
      statusMessage: resumeOffset > 0 ? 'Resuming video bytes...' : 'Streaming video bytes...',
      speedBytesPerSecond: 0,
      bytesDownloaded: resumeOffset,
    });

    const estimatedTotal =
      currentJob?.totalBytes && currentJob.totalBytes > 0
        ? currentJob.totalBytes
        : currentJob?.media.estimatedSizeBytes && currentJob.media.estimatedSizeBytes > 0
        ? currentJob.media.estimatedSizeBytes
        : undefined;

    const speedTracker = createSpeedTracker(0.25);
    let lastProgressTime = 0;
    const callback = (data: FileSystem.DownloadProgressData) => {
      const now = Date.now();
      const isComplete =
        data.totalBytesExpectedToWrite > 0 &&
        data.totalBytesWritten >= data.totalBytesExpectedToWrite;

      if (!isComplete && now - lastProgressTime < 150) {
        return;
      }
      lastProgressTime = now;

      const bytesDownloaded = data.totalBytesWritten;
      const speed = speedTracker.update(bytesDownloaded, now);
      const totalBytes =
        data.totalBytesExpectedToWrite > 0
          ? data.totalBytesExpectedToWrite
          : estimatedTotal;

      updateJobInQueue(jobId, {
        bytesDownloaded,
        totalBytes,
        speedBytesPerSecond: speed,
        statusMessage: 'Downloading...',
      });

      const pct = totalBytes && totalBytes > 0 ? (bytesDownloaded / totalBytes) * 100 : 0;
      notifyDownloadProgress(
        jobId,
        currentJob?.media.title || 'Video',
        pct,
        formatSpeed(speed)
      ).catch(() => {});
    };

    notifyDownloadStarted(jobId, currentJob?.media.title || 'Video').catch(() => {});

    // YouTube HD: separate video + audio streams, downloaded in pieces and joined on the phone.
    if (currentJob?.media.platform === 'youtube' && currentJob.media.audioUrl && /googlevideo\.com/i.test(mediaUrl)) {
      await runYouTubeAdaptiveDownload(
        jobId,
        mediaUrl,
        currentJob.media.audioUrl,
        tempPath,
        safeFilename,
        currentJob.media.httpHeaders || {},
        callback,
        isResume && canResume
      );
      return;
    }

    // YouTube direct streams are fetched in small ranged pieces; one big request gets refused or throttled.
    if (currentJob?.media.platform === 'youtube' && /googlevideo\.com/i.test(mediaUrl)) {
      await runYouTubeChunkedDownload(
        jobId,
        mediaUrl,
        tempPath,
        safeFilename,
        currentJob.media.httpHeaders || {},
        estimatedTotal,
        callback,
        isResume && canResume
      );
      return;
    }

    // Ensure secure HTTPS URL on Android for remote production domains (preserve HTTP for local IPs)
    let targetUrl = mediaUrl;
    const isLocalNetwork = /^(https?:\/\/)?(127\.0\.0\.1|localhost|10\.\d+|192\.168\.\d+|172\.(1[6-9]|2\d|3[0-1]))(:[0-9]+)?/i.test(targetUrl);
    if (targetUrl.startsWith('http://') && !isLocalNetwork) {
      targetUrl = targetUrl.replace(/^http:\/\//i, 'https://');
    }

    // Proxy endpoints (/v1/stream) already have upstream headers stored on the server.
    // Direct CDN URLs need the extracted TikTok cookies & headers.
    // Also include ngrok bypass header so ngrok tunnels stream seamlessly.
    const isProxyUrl = targetUrl.includes('/v1/stream/');
    const headers: Record<string, string> = {
      ...(isProxyUrl ? {} : (currentJob?.media.httpHeaders || {})),
      'ngrok-skip-browser-warning': 'true',
    };

    let downloadResumable = FileSystem.createDownloadResumable(
      targetUrl,
      tempPath,
      { headers },
      callback,
      resumeOffset > 0 ? String(resumeOffset) : undefined
    );

    activeDownloadSessions.set(jobId, downloadResumable);

    let result: FileSystem.FileSystemDownloadResult | undefined;
    try {
      result = await downloadResumable.downloadAsync();
    } catch (streamErr) {
      console.warn(`Resumable stream download threw for ${jobId}, checking fallback:`, streamErr);
      if (resumeOffset === 0) {
        try {
          result = await FileSystem.downloadAsync(targetUrl, tempPath, { headers });
        } catch (directErr) {
          console.warn(`Direct downloadAsync also failed:`, directErr);
        }
      }
    }

    // Check if job was paused or cancelled while download was in flight
    const jobAfter = getQueue().find((j) => j.id === jobId);
    if (jobAfter?.state === 'PAUSED' || jobAfter?.state === 'CANCELLED') {
      return;
    }

    // Resilient fallback: If proxy stream failed, attempt direct CDN URL
    if (
      (!result || (result.status !== 200 && result.status !== 206)) &&
      currentJob?.media.directMediaUrl &&
      isProxyUrl
    ) {
      const directUrl = currentJob.media.directMediaUrl;
      const directHeaders = currentJob.media.httpHeaders;
      downloadResumable = FileSystem.createDownloadResumable(
        directUrl,
        tempPath,
        directHeaders ? { headers: directHeaders } : {},
        callback,
        resumeOffset > 0 ? String(resumeOffset) : undefined
      );
      activeDownloadSessions.set(jobId, downloadResumable);
      result = await downloadResumable.downloadAsync();
    }

    if (!result || (result.status !== 200 && result.status !== 206)) {
      activeDownloadSessions.delete(jobId);

      // If server returned 416 Range Not Satisfiable, server cache lacks the offset.
      // Reset partial bytes so the next retry restarts cleanly from 0% without looping!
      if (result?.status === 416) {
        try {
          await FileSystem.deleteAsync(tempPath, { idempotent: true });
        } catch {
          // Ignore
        }
      }

      let partialBytes = 0;
      try {
        const fileInfo = await FileSystem.getInfoAsync(tempPath);
        if (fileInfo.exists && !fileInfo.isDirectory && fileInfo.size > 0) {
          partialBytes = fileInfo.size;
        }
      } catch {
        partialBytes = 0;
      }

      failJob(jobId, {
        bytesDownloaded: canResume && partialBytes > 0 ? partialBytes : (currentJob?.bytesDownloaded || 0),
        statusMessage: canResume && partialBytes > 0 ? 'Download interrupted. Tap to resume.' : 'Download failed',
        errorMessage: `Server returned HTTP status ${result?.status ?? 'unknown'}.`,
        isRetryable: true,
        supportsResume: canResume && partialBytes > 0,
      });
      processNextQueuedJob().catch(() => {});
      return;
    }

    await finalizeSuccessfulDownload(jobId, tempPath, safeFilename);
  } catch (err: any) {
    dismissDownloadNotification(jobId).catch(() => {});
    const jobAfterError = getQueue().find((j) => j.id === jobId);
    if (jobAfterError?.state === 'CANCELLED' || jobAfterError?.state === 'PAUSED') {
      return;
    }

    // Attempt direct CDN fallback on network/socket error from proxy
    if (jobAfterError?.media.directMediaUrl && mediaUrl.includes('/v1/stream/')) {
      try {
        const directUrl = jobAfterError.media.directMediaUrl;
        const directHeaders = jobAfterError.media.httpHeaders;
        const fallbackResumable = FileSystem.createDownloadResumable(
          directUrl,
          tempPath,
          directHeaders ? { headers: directHeaders } : {},
          (data) => {
            const fallbackTotal =
              data.totalBytesExpectedToWrite > 0
                ? data.totalBytesExpectedToWrite
                : jobAfterError.totalBytes ?? jobAfterError.media.estimatedSizeBytes;
            updateJobInQueue(jobId, {
              bytesDownloaded: data.totalBytesWritten,
              totalBytes: fallbackTotal,
              statusMessage: 'Downloading...',
            });
          }
        );
        activeDownloadSessions.set(jobId, fallbackResumable);
        const fallbackResult = await fallbackResumable.downloadAsync();
        if (fallbackResult && (fallbackResult.status === 200 || fallbackResult.status === 206)) {
          await finalizeSuccessfulDownload(jobId, tempPath, safeFilename);
          return;
        }
      } catch {
        // Fall through to error handler
      }
    }

    activeDownloadSessions.delete(jobId);

    let savedBytes = 0;
    try {
      const fileInfo = await FileSystem.getInfoAsync(tempPath);
      if (fileInfo.exists && !fileInfo.isDirectory && fileInfo.size > 0) {
        savedBytes = fileInfo.size;
      }
    } catch {
      savedBytes = 0;
    }

    const canResume = jobAfterError ? isResumeSupported(jobAfterError) : false;

    if (!canResume && savedBytes > 0) {
      // For unseekable streams (like live ffmpeg pipe without range support), clear partial corrupt data
      try {
        await FileSystem.deleteAsync(tempPath, { idempotent: true });
      } catch {
        // Ignore
      }
      savedBytes = 0;
    }

    failJob(jobId, {
      bytesDownloaded: savedBytes > 0 ? savedBytes : (jobAfterError?.bytesDownloaded || 0),
      statusMessage: canResume && savedBytes > 0
        ? 'Connection interrupted. Tap Retry to resume.'
        : 'Download interrupted',
      errorMessage: err?.message || 'Download was interrupted. Please retry.',
      isRetryable: true,
      supportsResume: canResume && savedBytes > 0,
    });
    processNextQueuedJob().catch(() => {});
  }
}

async function executeResumeStream(
  jobId: string,
  session: FileSystem.DownloadResumable,
  tempPath: string,
  safeFilename: string
) {
  try {
    let result: FileSystem.FileSystemDownloadResult | undefined;
    try {
      result = await session.resumeAsync();
    } catch (resumeErr) {
      console.warn(`session.resumeAsync failed for ${jobId}, falling back to reconstructed stream:`, resumeErr);
      const job = getQueue().find((j) => j.id === jobId);
      if (job && isResumeSupported(job)) {
        await executeDownloadStream(jobId, job.media.mediaUrl, tempPath, safeFilename, true);
        return;
      }
      throw resumeErr;
    }

    const jobAfter = getQueue().find((j) => j.id === jobId);
    if (jobAfter?.state === 'PAUSED' || jobAfter?.state === 'CANCELLED') {
      return;
    }

    if (!result || (result.status !== 200 && result.status !== 206)) {
      activeDownloadSessions.delete(jobId);
      failJob(jobId, {
        statusMessage: 'Download failed',
        errorMessage: `Server returned HTTP status ${result?.status ?? 'unknown'}.`,
        isRetryable: true,
      });
      processNextQueuedJob().catch(() => {});
      return;
    }

    await finalizeSuccessfulDownload(jobId, tempPath, safeFilename);
  } catch (err: any) {
    dismissDownloadNotification(jobId).catch(() => {});
    const jobAfterError = getQueue().find((j) => j.id === jobId);
    if (jobAfterError?.state === 'CANCELLED' || jobAfterError?.state === 'PAUSED') {
      return;
    }
    activeDownloadSessions.delete(jobId);
    failJob(jobId, {
      statusMessage: 'Download error',
      errorMessage: err?.message || 'An unexpected error occurred during resumed download.',
      isRetryable: true,
    });
    processNextQueuedJob().catch(() => {});
  }
}

export async function pauseDownload(jobId: string): Promise<boolean> {
  dismissDownloadNotification(jobId).catch(() => {});
  const session = activeDownloadSessions.get(jobId);
  if (!session) {
    // Still waiting for its turn or for its link: nothing is running yet, so just hold it.
    const state = getQueue().find((j) => j.id === jobId)?.state;
    if (state !== 'QUEUED' && state !== 'RESOLVING') return false;
    updateJobInQueue(jobId, { state: 'PAUSED', statusMessage: 'Paused by user' });
    return true;
  }

  try {
    updateJobInQueue(jobId, {
      state: 'PAUSED',
      statusMessage: 'Paused by user',
    });
    await session.pauseAsync();
    processNextQueuedJob().catch(() => {});
    return true;
  } catch {
    return false;
  }
}

export async function resumeDownload(jobId: string): Promise<boolean> {
  const job = getQueue().find((j) => j.id === jobId);
  if (!job) return false;

  if (job.media.needsResolve) {
    updateJobInQueue(jobId, { state: 'QUEUED', statusMessage: 'Waiting in queue...', errorMessage: undefined, retryAt: undefined });
    processNextQueuedJob().catch(() => {});
    return true;
  }

  const session = activeDownloadSessions.get(jobId);
  const safeName = sanitizeFilename(job.media.title);
  const tempPath = job.tempFilePath || `${DOWNLOADS_TEMP_DIR}${jobId}.tmp`;

  if (job.media.platform === 'youtube' && job.media.format !== 'mp3' && isResumeSupported(job)) {
    updateJobInQueue(jobId, {
      state: 'DOWNLOADING',
      statusMessage: 'Resuming download...',
    });
    // Let the paused download finish writing its last piece first, so two writers never touch one file.
    for (let i = 0; i < 240 && activeDownloadSessions.has(jobId); i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    executeDownloadStream(jobId, job.media.mediaUrl, tempPath, safeName, true);
    return true;
  }

  if (session) {
    try {
      updateJobInQueue(jobId, {
        state: 'DOWNLOADING',
        statusMessage: 'Resuming download...',
      });
      executeResumeStream(jobId, session, tempPath, safeName);
      return true;
    } catch {
      // Fall through to reconstructed resume
    }
  }

  // Session was not in memory (e.g. app was minimized, backgrounded, or restarted)
  if (isResumeSupported(job)) {
    updateJobInQueue(jobId, {
      state: 'DOWNLOADING',
      statusMessage: 'Resuming download...',
    });
    executeDownloadStream(jobId, job.media.mediaUrl, tempPath, safeName, true);
    return true;
  }

  // Fallback: restart if resume not supported for this media type
  await retryDownload(jobId);
  return true;
}

export async function cancelDownload(jobId: string): Promise<void> {
  dismissDownloadNotification(jobId).catch(() => {});
  const session = activeDownloadSessions.get(jobId);
  if (session) {
    try {
      await session.cancelAsync();
    } catch {
      // Ignore
    }
    activeDownloadSessions.delete(jobId);
  }

  const job = getQueue().find((j) => j.id === jobId);
  if (job?.tempFilePath) {
    await deleteYouTubeParts(job.tempFilePath);
  }

  updateJobInQueue(jobId, {
    state: 'CANCELLED',
    statusMessage: 'Cancelled by user',
  });
  processNextQueuedJob().catch(() => {});
}

export async function removeDownloadJob(jobId: string): Promise<void> {
  dismissDownloadNotification(jobId).catch(() => {});
  const session = activeDownloadSessions.get(jobId);
  if (session) {
    try {
      await session.cancelAsync();
    } catch {
      // Ignore
    }
    activeDownloadSessions.delete(jobId);
  }

  const job = getQueue().find((j) => j.id === jobId);
  if (job?.tempFilePath) {
    await deleteYouTubeParts(job.tempFilePath);
  }

  removeJobFromQueue(jobId);
  processNextQueuedJob().catch(() => {});
}

/** Empties the queue. Waiting jobs go first, so none of them starts while the others are removed. */
export async function removeAllDownloadJobs(): Promise<void> {
  const jobs = getQueue();
  const isWaiting = (j: DownloadJob) => j.state === 'QUEUED' || j.state === 'RESOLVING';
  for (const job of jobs.filter(isWaiting)) updateJobInQueue(job.id, { state: 'CANCELLED' });
  for (const job of jobs) await removeDownloadJob(job.id);
}

export async function retryDownload(jobId: string, automatic: boolean = false): Promise<void> {
  const job = getQueue().find((j) => j.id === jobId);
  if (!job) return;
  if (!automatic) {
    autoRetryCounts.delete(jobId);
    updateJobInQueue(jobId, { autoRetries: 0, interruptions: 0, retryAt: undefined });
  }

  const settings = await getSettings();
  const maxConcurrency = Math.max(1, settings.maxConcurrentDownloads || 2);
  const isSlotAvailable = usedSlots(jobId) < maxConcurrency;

  const retryCount = (job.retryCount || 0) + 1;
  const safeName = sanitizeFilename(job.media.title);
  const tempPath = job.tempFilePath || `${DOWNLOADS_TEMP_DIR}${jobId}.tmp`;

  const canResume = isResumeSupported(job);
  let preservedBytes = 0;
  if (canResume) {
    try {
      if (job.media.platform === 'youtube' && job.media.format !== 'mp3') {
        preservedBytes = await youTubePreservedBytes(tempPath);
      } else {
        const fileInfo = await FileSystem.getInfoAsync(tempPath);
        if (fileInfo.exists && !fileInfo.isDirectory && fileInfo.size > 0) {
          preservedBytes = fileInfo.size;
        }
      }
    } catch {
      preservedBytes = 0;
    }
  }

  // Playlist videos start over with a new link, because the old one may have expired. YouTube
  // downloads that already have bytes on disk fetch their own new link and continue.
  const continuesYouTube = job.media.platform === 'youtube' && preservedBytes > 0;
  if (job.media.needsResolve || (job.media.batchQuality && !automatic && !continuesYouTube)) {
    updateJobInQueue(jobId, {
      state: 'QUEUED',
      media: { ...job.media, needsResolve: true },
      statusMessage: 'Waiting in queue...',
      errorMessage: undefined,
      retryCount,
      bytesDownloaded: 0,
      supportsResume: false,
    });
    processNextQueuedJob().catch(() => {});
    return;
  }

  updateJobInQueue(jobId, {
    state: isSlotAvailable ? 'DOWNLOADING' : 'QUEUED',
    statusMessage: isSlotAvailable
      ? preservedBytes > 0
        ? `Resuming (attempt ${retryCount})...`
        : `Retrying (attempt ${retryCount})...`
      : 'Waiting in queue...',
    errorMessage: undefined,
    retryCount,
    bytesDownloaded: preservedBytes,
    supportsResume: canResume && preservedBytes > 0,
  });

  if (isSlotAvailable) {
    executeDownloadStream(jobId, job.media.mediaUrl, tempPath, safeName, preservedBytes > 0);
  }
}

// Auto-reconnect backgrounded downloads when app returns to foreground
if (typeof AppState?.addEventListener === 'function') {
  AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
    if (nextAppState === 'active') {
      const queue = getQueue();
      // Look for active downloading jobs whose network connection dropped while backgrounded
      const droppedJobs = queue.filter(
        (j) => j.state === 'DOWNLOADING' && !activeDownloadSessions.has(j.id) && !claimedSlots.has(j.id) && !autoRetryPending.has(j.id)
      );
      for (const dropped of droppedJobs) {
        resumeDownload(dropped.id).catch(() => {});
      }
    }
  });
}
