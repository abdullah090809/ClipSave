import { processNextQueuedJob } from './downloadEngine';
import { startQueueService } from './shareIntent';
import { getQueue, isQueueLoaded, loadQueueFromStorage, subscribeQueue } from '../storage/queueStore';
import type { DownloadJob } from '../types';

const PENDING_STATES = new Set(['QUEUED', 'RESOLVING', 'DOWNLOADING', 'FINALIZING']);
const TICK_MS = 2000;
/** Android 15 allows this kind of service about 6 hours a day, so stop before it forces us to. */
const MAX_RUN_MS = 5.5 * 60 * 60 * 1000;

let activeRunners = 0;

export function hasPendingWork(jobs: DownloadJob[]): boolean {
  return jobs.some((j) => PENDING_STATES.has(j.state));
}

/**
 * Stays running while anything is waiting, downloading or due for a retry. It runs inside the
 * Android foreground service, which is what lets this work go on after the person leaves ClipSave.
 */
export async function runQueueUntilIdle(alsoBusy: () => boolean = () => false): Promise<void> {
  activeRunners++;
  try {
    if (!isQueueLoaded()) await loadQueueFromStorage();
    const stopAt = Date.now() + MAX_RUN_MS;
    while (Date.now() < stopAt && (alsoBusy() || hasPendingWork(getQueue()))) {
      await processNextQueuedJob().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, TICK_MS));
    }
  } finally {
    activeRunners--;
  }
}

/** Starts the background service whenever there is work and nothing is looking after it. */
export function keepQueueRunningInBackground(): () => void {
  let lastRequest = 0;
  return subscribeQueue((jobs) => {
    if (activeRunners > 0 || !hasPendingWork(jobs)) return;
    if (Date.now() - lastRequest < 5000) return;
    lastRequest = Date.now();
    startQueueService();
  });
}
