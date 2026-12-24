import * as MediaLibrary from 'expo-media-library';
import { checkAndWarmBackend, resolveMediaUrl } from './apiClient';
import { startDownload, queueLinkForRetry, queueWholeList } from './downloadEngine';
import { extractSharedUrl } from './shareIntent';
import { notifyQuickDownloadFailed, notifyListStarted } from './notificationManager';
import { runQuickDownload, QuickDownloadDeps, QuickDownloadResult } from './quickDownloadCore';
import { getSettings } from '../storage/settingsStore';
import { getQueue, isQueueLoaded, loadQueueFromStorage, subscribeQueue } from '../storage/queueStore';
import { validateMediaUrl } from '../utils/urlValidator';
import type { DownloadJob } from '../types';

/** Longest a background download is waited on before ClipSave stops tracking it. */
const MAX_WAIT_MS = 45 * 60 * 1000;
const STOP_STATES = new Set(['COMPLETED', 'FAILED', 'CANCELLED', 'PAUSED']);

function waitForJob(jobId: string): Promise<Pick<DownloadJob, 'state' | 'errorMessage' | 'statusMessage'> | null> {
  return new Promise((resolve) => {
    let finished = false;
    let unsubscribe: () => void = () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (job: DownloadJob | null) => {
      if (finished) return;
      finished = true;
      if (timer) clearTimeout(timer);
      unsubscribe();
      resolve(job);
    };
    const check = (jobs: DownloadJob[]) => {
      const job = jobs.find((j) => j.id === jobId);
      if (job && STOP_STATES.has(job.state)) finish(job);
    };

    timer = setTimeout(() => finish(null), MAX_WAIT_MS);
    unsubscribe = subscribeQueue(check);
    // subscribeQueue only replays once the queue is loaded; look right now as well.
    check(getQueue());
  });
}

const realDeps: QuickDownloadDeps = {
  extractUrl: extractSharedUrl,
  validateUrl: validateMediaUrl,
  getSettings,
  warmBackend: checkAndWarmBackend,
  resolve: resolveMediaUrl,
  hasGalleryPermission: async () => {
    const perm = await MediaLibrary.getPermissionsAsync(false, ['photo', 'video']);
    return !!(perm?.granted || perm?.status === 'granted');
  },
  startDownload,
  waitForJob,
  notifyFailure: notifyQuickDownloadFailed,
};

/**
 * Downloads the video in a link shared from another app, without any screen. Runs inside the
 * Android foreground service (see ShareDownloadService.kt), also when ClipSave was not running.
 */
export async function quickDownloadFromSharedText(
  sharedText: string | null | undefined,
  shareId?: string,
  redelivered?: boolean
): Promise<QuickDownloadResult | null> {
  // A fresh background process has an empty queue; an already running app has loaded it.
  if (!isQueueLoaded()) await loadQueueFromStorage();
  // Already in the queue from before Android restarted us: the queue looks after it.
  if (redelivered && shareId && getQueue().some((j) => j.shareId === shareId)) return null;
  return runQuickDownload(sharedText, {
    ...realDeps,
    startDownload: (media) => startDownload(media, shareId),
    downloadList: async (url, quality) => {
      // The server may still be waking up, so a temporary failure gets two more tries.
      for (let attempt = 1; ; attempt++) {
        try {
          return await queueWholeList(url, quality, shareId);
        } catch (error) {
          if (!(error as { isRetryable?: boolean } | null)?.isRetryable || attempt >= 3) throw error;
          await new Promise((resolve) => setTimeout(resolve, 30000 * attempt));
        }
      }
    },
    notifyListStarted,
    queueForRetry: (url, platform, quality) => queueLinkForRetry(url, platform, quality, shareId),
  });
}
