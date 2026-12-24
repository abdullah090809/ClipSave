import { quickDownloadFromSharedText } from './quickDownload';
import { runQueueUntilIdle } from './queueRunner';

export interface ShareTaskData {
  /** The shared text. Missing when the service was started only to look after the queue. */
  text?: string;
  shareId?: string;
  /** Android restarted the service and handed the same share over again. */
  redelivered?: boolean;
}

/**
 * Background task started by ShareDownloadService.kt. Registered in index.js. It never throws: the
 * service stops when this finishes, which is when nothing is left to download or retry.
 */
export async function shareDownloadTask(data?: ShareTaskData): Promise<void> {
  let sharing = !!data?.text;
  const share = sharing
    ? quickDownloadFromSharedText(data?.text, data?.shareId, data?.redelivered)
        .catch((err) => console.warn('Background share download failed:', err))
        .finally(() => {
          sharing = false;
        })
    : Promise.resolve();
  try {
    await Promise.all([share, runQueueUntilIdle(() => sharing)]);
  } catch (err) {
    console.warn('Background download task failed:', err);
  }
}
