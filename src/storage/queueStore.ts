import AsyncStorage from '@react-native-async-storage/async-storage';
import { DownloadJob, DownloadState } from '../types';

const QUEUE_KEY = '@clipsave_queue_v1';

type QueueListener = (jobs: DownloadJob[]) => void;
const listeners = new Set<QueueListener>();

let memoryJobs: DownloadJob[] = [];
let isLoaded = false;

// Performance optimization: Throttle storage persistence & notifications during streaming
let persistTimeout: ReturnType<typeof setTimeout> | null = null;
let notifyTimeout: ReturnType<typeof setTimeout> | null = null;
let lastNotifyTime = 0;
const NOTIFY_THROTTLE_MS = 120; // Max ~8 UI updates/sec during high-speed byte streaming
const PERSIST_THROTTLE_MS = 1000; // Persist to AsyncStorage at most once per second for byte progress
/** A job that keeps getting cut off stops restarting by itself after this many times. */
const MAX_INTERRUPTIONS = 5;

export const subscribeQueue = (listener: QueueListener): (() => void) => {
  listeners.add(listener);
  if (isLoaded) {
    listener([...memoryJobs]);
  }
  return () => {
    listeners.delete(listener);
  };
};

const dispatchListeners = () => {
  const snapshot = [...memoryJobs];
  listeners.forEach((l) => l(snapshot));
  lastNotifyTime = Date.now();
};

const schedulePersistence = (immediate = false) => {
  if (persistTimeout) {
    clearTimeout(persistTimeout);
    persistTimeout = null;
  }

  const doPersist = () => {
    AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(memoryJobs)).catch(() => {});
  };

  if (immediate) {
    doPersist();
  } else {
    persistTimeout = setTimeout(doPersist, PERSIST_THROTTLE_MS);
  }
};

const notifyListeners = (immediate = true) => {
  if (immediate) {
    if (notifyTimeout) {
      clearTimeout(notifyTimeout);
      notifyTimeout = null;
    }
    dispatchListeners();
    schedulePersistence(true);
  } else {
    const elapsed = Date.now() - lastNotifyTime;
    if (elapsed >= NOTIFY_THROTTLE_MS) {
      if (notifyTimeout) {
        clearTimeout(notifyTimeout);
        notifyTimeout = null;
      }
      dispatchListeners();
      schedulePersistence(false);
    } else if (!notifyTimeout) {
      notifyTimeout = setTimeout(() => {
        notifyTimeout = null;
        dispatchListeners();
        schedulePersistence(false);
      }, NOTIFY_THROTTLE_MS - elapsed);
    }
  }
};

let loadQueuePromise: Promise<DownloadJob[]> | null = null;

export const loadQueueFromStorage = async (): Promise<DownloadJob[]> => {
  if (loadQueuePromise) {
    return loadQueuePromise;
  }
  // Already loaded in this process (for example by a background download started from the share
  // sheet). Loading again would mark downloads that are running right now as interrupted.
  if (isLoaded) {
    return [...memoryJobs];
  }
  loadQueuePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(QUEUE_KEY);
      if (raw) {
        const parsed: DownloadJob[] = JSON.parse(raw);
        // Process death reconciliation: an interrupted download goes back in line by itself. One cut off
        // while saving is left for the user, because saving again could put it in the gallery twice.
        memoryJobs = parsed.map((job) => {
          const interruptions = job.interruptions ?? 0;
          if (job.state === 'DOWNLOADING' && interruptions < MAX_INTERRUPTIONS) {
            // On-device YouTube downloads continue from their part files; others need a fresh link.
            const continues =
              job.media.platform === 'youtube' &&
              job.media.format !== 'mp3' &&
              job.bytesDownloaded > 0 &&
              /googlevideo\.com/i.test(String(job.media.mediaUrl ?? ''));
            return {
              ...job,
              state: 'QUEUED' as DownloadState,
              media: continues ? job.media : { ...job.media, needsResolve: true },
              bytesDownloaded: continues ? job.bytesDownloaded : 0,
              interruptions: interruptions + 1,
              statusMessage: 'Waiting to continue...',
            };
          }
          if (job.state === 'DOWNLOADING' || job.state === 'FINALIZING') {
            return {
              ...job,
              state: 'FAILED' as DownloadState,
              statusMessage: 'Interrupted by app termination',
              errorMessage: 'Process closed during download. You can tap Retry to resume.',
              isRetryable: true,
            };
          }
          // Was looking up its link: it goes back to waiting for its turn.
          if (job.state === 'RESOLVING') {
            return { ...job, state: 'QUEUED' as DownloadState, statusMessage: 'Waiting in queue...' };
          }
          return job;
        });
      }
    } catch {
      memoryJobs = [];
    } finally {
      loadQueuePromise = null;
    }
    isLoaded = true;
    notifyListeners(true);
    return [...memoryJobs];
  })();
  return loadQueuePromise;
};

export const getQueue = (): DownloadJob[] => [...memoryJobs];

/** True once the saved queue has been read in this process. */
export const isQueueLoaded = (): boolean => isLoaded;

export const addJobToQueue = (job: DownloadJob): void => {
  const existingIdx = memoryJobs.findIndex((j) => j.id === job.id);
  if (existingIdx >= 0) {
    memoryJobs[existingIdx] = job;
  } else {
    memoryJobs.unshift(job);
  }
  notifyListeners(true);
};

/** Adds many jobs in one go, shown in the order given, with a single save and screen update. */
export const addJobsToQueue = (jobs: DownloadJob[]): void => {
  if (jobs.length === 0) return;
  memoryJobs = [...jobs, ...memoryJobs];
  notifyListeners(true);
};

export const updateJobInQueue = (id: string, updates: Partial<DownloadJob>): void => {
  const idx = memoryJobs.findIndex((j) => j.id === id);
  if (idx >= 0) {
    const current = memoryJobs[idx];
    if (!current) return;
    
    // Check if this is only a byte progress update while in DOWNLOADING state
    const isProgressOnly =
      updates.state === undefined &&
      (updates.bytesDownloaded !== undefined || updates.statusMessage !== undefined);

    memoryJobs[idx] = {
      ...current,
      ...updates,
      updatedAt: new Date().toISOString(),
    };

    // If state changes or terminal event occurs, notify and persist immediately.
    // If only bytes/progress changed, use throttled notification.
    notifyListeners(!isProgressOnly);
  }
};

export const removeJobFromQueue = (id: string): void => {
  memoryJobs = memoryJobs.filter((j) => j.id !== id);
  notifyListeners(true);
};

export const clearTerminalJobs = (): void => {
  memoryJobs = memoryJobs.filter(
    (j) => j.state !== 'COMPLETED' && j.state !== 'CANCELLED' && j.state !== 'FAILED'
  );
  notifyListeners(true);
};
