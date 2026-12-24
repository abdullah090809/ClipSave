import * as FileSystem from 'expo-file-system/legacy';
import { queueLinkForRetry, RETRY_DELAYS_MS, _resetActiveSessionsForTesting } from './downloadEngine';
import { runQueueUntilIdle } from './queueRunner';
import { getQueue, removeJobFromQueue } from '../storage/queueStore';
import * as apiClient from './apiClient';

const URL = 'https://www.tiktok.com/@someone/video/7300000000000000000';
const found = {
  id: 'v1', sourceUrl: URL, platform: 'tiktok' as const, title: 'A video', author: 'someone',
  mediaUrl: 'https://cdn.example.com/a.mp4', format: 'mp4', isCleanSourceVerified: true,
};

describe('automatic retries', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    _resetActiveSessionsForTesting();
    getQueue().forEach((j) => removeJobFromQueue(j.id));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('a queued link waits for its time, then downloads', async () => {
    const lookUp = jest.spyOn(apiClient, 'resolveMediaUrl').mockResolvedValue(found);
    await queueLinkForRetry(URL, 'tiktok', '1080p', 'share-1');
    const running = runQueueUntilIdle();
    await jest.advanceTimersByTimeAsync((RETRY_DELAYS_MS[0] as number) - 5000);
    expect(lookUp).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(15000);
    await running;
    expect(getQueue()[0]?.state).toBe('COMPLETED');
    expect(getQueue()[0]?.shareId).toBe('share-1');
  });

  test('a link that keeps failing ends as FAILED after the last retry', async () => {
    const lookUp = jest.spyOn(apiClient, 'resolveMediaUrl').mockResolvedValue(found);
    (FileSystem.createDownloadResumable as jest.Mock).mockImplementation(() => ({
      downloadAsync: async () => ({ status: 503, uri: '' }),
      pauseAsync: jest.fn(), resumeAsync: jest.fn(), cancelAsync: jest.fn(),
    }));
    await queueLinkForRetry(URL, 'tiktok', '1080p');
    const running = runQueueUntilIdle();
    await jest.advanceTimersByTimeAsync(RETRY_DELAYS_MS.reduce((a, b) => a + b, 0) + 60000);
    await running;
    expect(getQueue()[0]?.state).toBe('FAILED');
    expect(getQueue()[0]?.autoRetries).toBe(RETRY_DELAYS_MS.length);
    // queueLinkForRetry counts as the first retry, so this many lookups remain.
    expect(lookUp).toHaveBeenCalledTimes(RETRY_DELAYS_MS.length);
  });
});
