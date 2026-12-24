import {
  startDownload,
  pauseDownload,
  resumeDownload,
  cancelDownload,
  retryDownload,
  isAutoRetryable,
  removeDownloadJob,
  getActiveDownloadSessionsCount,
  _resetActiveSessionsForTesting,
} from './downloadEngine';
import { getQueue, clearTerminalJobs } from '../storage/queueStore';
import { getHistory } from '../storage/historyStore';
import { ResolvedMedia } from '../types';
import * as FileSystem from 'expo-file-system/legacy';
import * as mediaManager from './mediaManager';

const sampleMedia: ResolvedMedia = {
  id: 'test_vid_001',
  sourceUrl: 'https://www.tiktok.com/@creator/video/1234567890',
  title: 'Sample Dance Video',
  author: 'DanceMaster',
  authorUsername: '@dancemaster',
  durationSeconds: 15.5,
  thumbnailUrl: 'https://example.com/thumb.jpg',
  mediaUrl: 'https://cdn.example.com/stream.mp4',
  estimatedSizeBytes: 4500000,
  format: 'mp4',
  isCleanSourceVerified: true,
};

describe('downloadEngine', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    _resetActiveSessionsForTesting();
    await clearTerminalJobs();
  });

  test('UT-DL-01: startDownload creates job and completes successfully', async () => {
    const jobId = await startDownload(sampleMedia);
    expect(jobId).toBeDefined();
    expect(typeof jobId).toBe('string');

    // Wait for async stream execution
    await new Promise((r) => setTimeout(r, 50));

    const queue = getQueue();
    const job = queue.find((j) => j.id === jobId);
    expect(job).toBeDefined();
    expect(job?.state).toBe('COMPLETED');
    expect(job?.statusMessage).toContain('Saved');

    // Verify history was recorded
    const history = await getHistory();
    const histItem = history.find((h) => h.id === `hist_${jobId}`);
    expect(histItem).toBeDefined();
    expect(histItem?.title).toBe(sampleMedia.title);

    // Verify session cleaned from active map
    expect(getActiveDownloadSessionsCount()).toBe(0);
  });

  test('UT-DL-02: pauseDownload transitions active session to PAUSED', async () => {
    let pauseCallback: (() => void) | null = null;
    const mockPause = jest.fn(async () => {});
    const mockDownload = jest.fn(
      () =>
        new Promise((resolve) => {
          pauseCallback = () => resolve(undefined as any);
        })
    );

    (FileSystem.createDownloadResumable as jest.Mock).mockReturnValueOnce({
      downloadAsync: mockDownload,
      pauseAsync: async () => {
        await mockPause();
        if (pauseCallback) (pauseCallback as any)();
      },
      resumeAsync: jest.fn(),
      cancelAsync: jest.fn(),
    });

    const jobId = await startDownload(sampleMedia);
    const queue = getQueue();
    expect(queue.find((j) => j.id === jobId)?.state).toBe('DOWNLOADING');

    const paused = await pauseDownload(jobId);
    expect(paused).toBe(true);

    const updatedJob = getQueue().find((j) => j.id === jobId);
    expect(updatedJob?.state).toBe('PAUSED');
    expect(mockPause).toHaveBeenCalledTimes(1);
  });

  test('UT-DL-03: resumeDownload resumes paused download session to COMPLETED', async () => {
    let pauseCallback: (() => void) | null = null;
    const mockResume = jest.fn(async () => ({
      status: 200,
      uri: 'file:///mock/resumed.mp4',
      totalBytesWritten: 4500000,
    }));

    (FileSystem.createDownloadResumable as jest.Mock).mockReturnValueOnce({
      downloadAsync: jest.fn(
        () =>
          new Promise((resolve) => {
            pauseCallback = () => resolve(undefined as any);
          })
      ),
      pauseAsync: jest.fn(async () => {
        if (pauseCallback) (pauseCallback as any)();
      }),
      resumeAsync: mockResume,
      cancelAsync: jest.fn(),
    });

    const jobId = await startDownload(sampleMedia);
    await pauseDownload(jobId);

    const resumed = await resumeDownload(jobId);
    expect(resumed).toBe(true);

    await new Promise((r) => setTimeout(r, 50));

    const finalJob = getQueue().find((j) => j.id === jobId);
    expect(finalJob?.state).toBe('COMPLETED');
    expect(mockResume).toHaveBeenCalledTimes(1);
  });

  test('UT-DL-04: cancelDownload terminates session and cleans temp file', async () => {
    const mockCancel = jest.fn(async () => {});
    (FileSystem.createDownloadResumable as jest.Mock).mockReturnValueOnce({
      downloadAsync: () => new Promise(() => {}), // Keep pending
      pauseAsync: jest.fn(),
      resumeAsync: jest.fn(),
      cancelAsync: mockCancel,
    });

    const jobId = await startDownload(sampleMedia);
    await cancelDownload(jobId);

    const cancelledJob = getQueue().find((j) => j.id === jobId);
    expect(cancelledJob?.state).toBe('CANCELLED');
    expect(mockCancel).toHaveBeenCalledTimes(1);
    expect(FileSystem.deleteAsync).toHaveBeenCalled();
  });

  test('UT-DL-05: retryDownload increments retry count and restarts stream', async () => {
    const jobId = await startDownload(sampleMedia);
    await new Promise((r) => setTimeout(r, 50));

    // Simulate retrying
    await retryDownload(jobId);
    await new Promise((r) => setTimeout(r, 50));

    const retriedJob = getQueue().find((j) => j.id === jobId);
    expect(retriedJob?.retryCount).toBe(1);
    expect(retriedJob?.state).toBe('COMPLETED');
  });

  test('UT-DL-06: server HTTP error puts the job back in line to retry later', async () => {
    (FileSystem.createDownloadResumable as jest.Mock).mockReturnValueOnce({
      downloadAsync: jest.fn(async () => ({ status: 503, uri: '' })),
      pauseAsync: jest.fn(),
      resumeAsync: jest.fn(),
      cancelAsync: jest.fn(),
    });

    const jobId = await startDownload(sampleMedia);
    await new Promise((r) => setTimeout(r, 50));

    const failedJob = getQueue().find((j) => j.id === jobId);
    expect(failedJob?.state).toBe('QUEUED');
    expect(failedJob?.autoRetries).toBe(1);
    expect(failedJob?.retryAt).toBeGreaterThan(Date.now());
    expect(failedJob?.media.needsResolve).toBe(true);
    expect(failedJob?.errorMessage).toContain('503');
    await removeDownloadJob(jobId);
  });

  test('UT-DL-07: storage save failure marks job FAILED without retry', async () => {
    jest.spyOn(mediaManager, 'saveCompletedMedia').mockResolvedValueOnce({
      success: false,
      finalUri: '',
      savedToGallery: false,
      message: 'Disk quota exceeded',
    });

    const jobId = await startDownload(sampleMedia);
    await new Promise((r) => setTimeout(r, 50));

    const failedJob = getQueue().find((j) => j.id === jobId);
    expect(failedJob?.state).toBe('FAILED');
    expect(failedJob?.isRetryable).toBe(false);
    expect(failedJob?.errorMessage).toContain('Disk quota exceeded');
  });

  test('UT-DL-08: removeDownloadJob removes job completely from queue and cleans active session', async () => {
    const jobId = await startDownload(sampleMedia);
    expect(getQueue().some((j) => j.id === jobId)).toBe(true);

    await removeDownloadJob(jobId);
    expect(getQueue().some((j) => j.id === jobId)).toBe(false);
  });

  test('UT-DL-09: respects maxConcurrentDownloads and automatically starts queued job when active slot frees up', async () => {
    const { saveSettings } = require('../storage/settingsStore');
    await saveSettings({ maxConcurrentDownloads: 1 });

    let finishFirstDownload: (() => void) | null = null;
    (FileSystem.createDownloadResumable as jest.Mock)
      .mockReturnValueOnce({
        downloadAsync: () =>
          new Promise((resolve) => {
            finishFirstDownload = () => resolve({ status: 200, uri: 'file:///mock/1.mp4' });
          }),
        pauseAsync: jest.fn(),
        resumeAsync: jest.fn(),
        cancelAsync: jest.fn(),
      })
      .mockReturnValueOnce({
        downloadAsync: jest.fn(async () => ({ status: 200, uri: 'file:///mock/2.mp4' })),
        pauseAsync: jest.fn(),
        resumeAsync: jest.fn(),
        cancelAsync: jest.fn(),
      });

    const job1Id = await startDownload(sampleMedia);
    const queueAfter1 = getQueue();
    expect(queueAfter1.find((j) => j.id === job1Id)?.state).toBe('DOWNLOADING');

    // Second download while job 1 is active with maxConcurrency = 1
    const media2 = { ...sampleMedia, id: 'test_vid_002', title: 'Second Video' };
    const job2Id = await startDownload(media2);
    const queueAfter2 = getQueue();
    expect(queueAfter2.find((j) => j.id === job2Id)?.state).toBe('QUEUED');
    expect(queueAfter2.find((j) => j.id === job2Id)?.statusMessage).toContain('Waiting in queue');

    // Now finish job 1
    if (finishFirstDownload) {
      (finishFirstDownload as any)();
    }
    await new Promise((r) => setTimeout(r, 60));

    const queueAfterFinish = getQueue();
    expect(queueAfterFinish.find((j) => j.id === job1Id)?.state).toBe('COMPLETED');
    // Job 2 should have been picked up by processNextQueuedJob and transitioned to DOWNLOADING or COMPLETED
    const job2State = queueAfterFinish.find((j) => j.id === job2Id)?.state;
    expect(['DOWNLOADING', 'FINALIZING', 'COMPLETED']).toContain(job2State);
  });

  test('UT-DL-10: isResumeSupported detects platform capabilities correctly', () => {
    const { isResumeSupported } = require('./downloadEngine');
    expect(isResumeSupported({ media: { platform: 'tiktok', format: 'mp4' } })).toBe(true);
    expect(isResumeSupported({ media: { platform: 'instagram', format: 'mp4' } })).toBe(true);
    expect(isResumeSupported({ media: { platform: 'facebook', format: 'mp4' } })).toBe(true);
    expect(isResumeSupported({ media: { platform: 'youtube', format: 'mp3' } })).toBe(true);
    expect(isResumeSupported({ media: { platform: 'youtube', format: 'mp4' } })).toBe(false);
    expect(isResumeSupported({ media: { platform: 'youtube', format: 'mp4', mediaUrl: 'https://rr1---sn.googlevideo.com/videoplayback?clen=1' } })).toBe(true);
  });

  test('UT-DL-11: retryDownload preserves downloaded bytes and passes resume offset to createDownloadResumable', async () => {
    (FileSystem.getInfoAsync as jest.Mock).mockResolvedValue({
      exists: true,
      isDirectory: false,
      size: 3200000,
    });

    const jobId = await startDownload(sampleMedia);
    await new Promise((r) => setTimeout(r, 50));

    // Simulate retrying with 3.2MB already on disk
    await retryDownload(jobId);

    const queue = getQueue();
    const retriedJob = queue.find((j) => j.id === jobId);
    expect(retriedJob?.bytesDownloaded).toBe(3200000);
    expect(retriedJob?.supportsResume).toBe(true);

    // Verify createDownloadResumable received resumeData offset
    const lastCall = (FileSystem.createDownloadResumable as jest.Mock).mock.calls.slice(-1)[0];
    expect(lastCall[4]).toBe('3200000');
  });
});


describe('automatic retry rules', () => {
  test('retries connection problems and YouTube refusals', () => {
    expect(isAutoRetryable(new Error('Network request failed'))).toBe(true);
    expect(isAutoRetryable(new Error('YouTube kept refusing the download (HTTP 403) for 5 minutes.'))).toBe(true);
    expect(isAutoRetryable(new Error('Request timed out'))).toBe(true);
  });

  test('does not retry what waiting cannot fix', () => {
    expect(isAutoRetryable(new Error('Not enough free storage. This download needs about 2 GB'))).toBe(false);
    expect(isAutoRetryable(new Error('YouTube refused the download (HTTP 410).'))).toBe(false);
    expect(isAutoRetryable(new Error('YouTube refused the download (HTTP 404).'))).toBe(false);
    const stopped = new Error('stopped');
    stopped.name = 'DownloadStoppedError';
    expect(isAutoRetryable(stopped)).toBe(false);
    expect(isAutoRetryable(undefined)).toBe(false);
  });
});
