import * as FileSystem from 'expo-file-system/legacy';
import { startBatchDownload, pauseDownload, resumeDownload, retryDownload, removeAllDownloadJobs, _resetActiveSessionsForTesting } from './downloadEngine';
import { resolveMediaUrl } from './apiClient';
import { getQueue } from '../storage/queueStore';
import { PlaylistVideo, ResolvedMedia } from '../types';

jest.mock('./apiClient', () => ({ resolveMediaUrl: jest.fn() }));
const resolveMock = resolveMediaUrl as jest.Mock;

const videos = (n: number): PlaylistVideo[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `v${i + 1}`,
    url: `https://www.tiktok.com/@maker/video/${i + 1}`,
    title: `Clip ${i + 1}`,
    author: 'Maker',
  }));

const found = (url: string): ResolvedMedia => ({
  id: url.split('/').pop()!,
  sourceUrl: url,
  platform: 'tiktok',
  title: `Clip ${url.split('/').pop()}`,
  author: 'Maker',
  mediaUrl: 'https://cdn.example.com/default.mp4',
  format: 'mp4',
  isCleanSourceVerified: true,
  availableFormats: ['1080p', '720p'].map((q) => ({
    id: q, label: q, quality: q, extension: 'mp4', isVideo: true, mediaUrl: `https://cdn.example.com/${q}.mp4`,
  })),
});

const states = () => getQueue().map((j) => j.state);
const run = (ms: number) => jest.advanceTimersByTimeAsync(ms);

/** Downloads that stay open until the test ends them. */
function holdDownloads() {
  const finish: (() => void)[] = [];
  (FileSystem.createDownloadResumable as jest.Mock).mockImplementation(() => {
    let end: (v: unknown) => void = () => {};
    return {
      downloadAsync: () => new Promise((r) => { end = r; finish.push(() => r({ status: 200, uri: 'file:///x' })); }),
      pauseAsync: async () => end(undefined),
      cancelAsync: async () => end(undefined),
      resumeAsync: jest.fn(),
    };
  });
  return finish;
}

describe('playlist downloads', () => {
  const original = (FileSystem.createDownloadResumable as jest.Mock).getMockImplementation();

  beforeEach(async () => {
    jest.useFakeTimers();
    await removeAllDownloadJobs();
    _resetActiveSessionsForTesting();
    resolveMock.mockReset().mockImplementation(async (url: string) => found(url));
    (FileSystem.createDownloadResumable as jest.Mock).mockImplementation(original);
  });
  afterEach(async () => {
    await removeAllDownloadJobs();
    await run(100000);
    jest.useRealTimers();
  });

  test('downloads every video, in list order, in the chosen quality', async () => {
    expect(await startBatchDownload(videos(5), 'tiktok', '720p')).toBe(5);
    await run(60000);
    expect(states()).toEqual(Array(5).fill('COMPLETED'));
    expect(getQueue().map((j) => j.media.title)).toEqual(['Clip 1', 'Clip 2', 'Clip 3', 'Clip 4', 'Clip 5']);
    expect(resolveMock.mock.calls.map((c) => c[0].split('/').pop())).toEqual(['1', '2', '3', '4', '5']);
    expect(getQueue()[0]!.media.mediaUrl).toBe('https://cdn.example.com/720p.mp4');
  });

  test('looks up links only when a slot is free, two at a time', async () => {
    const finish = holdDownloads();
    await startBatchDownload(videos(5), 'tiktok', '1080p');
    await run(30000);
    expect(resolveMock).toHaveBeenCalledTimes(2);
    expect(states()).toEqual(['DOWNLOADING', 'DOWNLOADING', 'QUEUED', 'QUEUED', 'QUEUED']);
    finish[0]!();
    await run(30000);
    expect(states()).toEqual(['COMPLETED', 'DOWNLOADING', 'DOWNLOADING', 'QUEUED', 'QUEUED']);
  });

  test('stays under 30 lookups a minute', async () => {
    await startBatchDownload(videos(60), 'tiktok', '1080p');
    await run(60000);
    expect(resolveMock.mock.calls.length).toBeGreaterThan(20);
    expect(resolveMock.mock.calls.length).toBeLessThanOrEqual(30);
  });

  test('a private video fails and the rest carry on; Retry looks it up again', async () => {
    resolveMock.mockImplementationOnce(async () => { throw { code: 'MEDIA_PRIVATE', message: 'This video is private', isRetryable: false }; });
    await startBatchDownload(videos(3), 'tiktok', '1080p');
    await run(60000);
    expect(states()).toEqual(['FAILED', 'COMPLETED', 'COMPLETED']);
    expect(getQueue()[0]!.errorMessage).toBe('This video is private');
    await retryDownload(getQueue()[0]!.id);
    await run(60000);
    expect(states()).toEqual(['COMPLETED', 'COMPLETED', 'COMPLETED']);
  });

  test('a busy server is tried again by itself', async () => {
    resolveMock.mockImplementationOnce(async () => { throw { code: 'HTTP_429', message: 'Too many requests', isRetryable: true }; });
    await startBatchDownload(videos(1), 'tiktok', '1080p');
    await run(60000);
    expect(states()).toEqual(['COMPLETED']);
    expect(resolveMock).toHaveBeenCalledTimes(2);
  });

  test('pausing everything stops the batch, and resuming finishes it', async () => {
    const finish = holdDownloads();
    await startBatchDownload(videos(4), 'tiktok', '1080p');
    await run(10000);
    getQueue().forEach((j) => pauseDownload(j.id));
    await run(30000);
    expect(states()).toEqual(Array(4).fill('PAUSED'));
    expect(resolveMock).toHaveBeenCalledTimes(2);
    await resumeDownload(getQueue()[3]!.id);
    await run(10000);
    expect(states()[3]).toBe('DOWNLOADING');
    finish[finish.length - 1]!();
    await run(1000);
    expect(states()[3]).toBe('COMPLETED');
  });

  test('pausing one video gives its place to the next', async () => {
    holdDownloads();
    await startBatchDownload(videos(3), 'tiktok', '1080p');
    await run(10000);
    await pauseDownload(getQueue()[0]!.id);
    await run(10000);
    expect(states()).toEqual(['PAUSED', 'DOWNLOADING', 'DOWNLOADING']);
  });

  test('clearing the queue during a lookup starts nothing else', async () => {
    let answer: (m: ResolvedMedia) => void = () => {};
    resolveMock.mockImplementation(() => new Promise((r) => { answer = r; }));
    await startBatchDownload(videos(6), 'tiktok', '1080p');
    await run(100);
    await removeAllDownloadJobs();
    answer(found('https://www.tiktok.com/@maker/video/1'));
    await run(30000);
    expect(getQueue()).toEqual([]);
    expect(resolveMock).toHaveBeenCalledTimes(1);
  });
});
