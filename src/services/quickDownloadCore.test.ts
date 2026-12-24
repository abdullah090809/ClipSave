import type { AppSettings, MediaFormatOption, ResolvedMedia } from '../types';
import { defaultSettings } from '../storage/settingsStore';
import { validateMediaUrl } from '../utils/urlValidator';
import { QuickDownloadDeps, runQuickDownload } from './quickDownloadCore';

const TIKTOK = 'https://www.tiktok.com/@someone/video/7300000000000000000';

const fmt = (quality: string, isVideo = true): MediaFormatOption => ({
  id: quality,
  label: quality,
  quality,
  extension: isVideo ? 'mp4' : 'mp3',
  isVideo,
  mediaUrl: `https://backend/stream/${quality}`,
  estimatedSizeBytes: 1000,
});

function makeMedia(qualities: string[], platform = 'tiktok'): ResolvedMedia {
  const formats = [...qualities.map((q) => fmt(q)), fmt('audio', false)];
  return {
    id: 'vid1',
    sourceUrl: TIKTOK,
    platform,
    title: 'A video',
    author: 'someone',
    mediaUrl: formats[0]!.mediaUrl,
    format: 'mp4',
    quality: formats[0]!.quality,
    availableFormats: formats,
    isCleanSourceVerified: true,
  };
}

function makeDeps(overrides: Partial<QuickDownloadDeps> & { settings?: Partial<AppSettings>; media?: ResolvedMedia } = {}) {
  const calls: string[] = [];
  const started: ResolvedMedia[] = [];
  const failures: string[] = [];
  const settings: AppSettings = { ...defaultSettings, ...overrides.settings };
  const deps: QuickDownloadDeps = {
    extractUrl: (t) => (t ? (/https?:\/\/\S+/.exec(t)?.[0] ?? null) : null),
    validateUrl: validateMediaUrl,
    getSettings: async () => settings,
    warmBackend: async () => { calls.push('warm'); },
    resolve: async () => { calls.push('resolve'); return overrides.media ?? makeMedia(['720p', '576p']); },
    hasGalleryPermission: async () => true,
    startDownload: async (m) => { calls.push('start'); started.push(m); return 'job1'; },
    waitForJob: async () => ({ state: 'COMPLETED', statusMessage: 'Saved to Gallery' }),
    notifyFailure: async (m) => { failures.push(m); },
    ...overrides,
  };
  return { deps, calls, started, failures };
}

describe('runQuickDownload', () => {
  test('a shared playlist is downloaded whole', async () => {
    const lists: string[] = [];
    const { deps, calls, failures } = makeDeps({
      downloadList: async (url) => { lists.push(url); return 3; },
    });
    const result = await runQuickDownload('https://www.youtube.com/playlist?list=PLabc123', deps);
    expect(result).toEqual({ ok: true, listCount: 3 });
    expect(lists).toEqual(['https://www.youtube.com/playlist?list=PLabc123']);
    expect(calls).not.toContain('resolve');
    expect(failures).toEqual([]);
  });

  test('a short link that turns out to be a collection is downloaded whole', async () => {
    const lists: string[] = [];
    const { deps, failures } = makeDeps({
      resolve: async () => { throw { code: 'IS_PLAYLIST', message: 'This is a list.', isRetryable: false }; },
      downloadList: async (url) => { lists.push(url); return 5; },
    });
    const result = await runQuickDownload('https://vt.tiktok.com/ZSGEjsMbQ/', deps);
    expect(result).toEqual({ ok: true, listCount: 5 });
    expect(lists).toHaveLength(1);
    expect(failures).toEqual([]);
  });

  test('downloads the quality asked for and wakes the server before resolving', async () => {
    const { deps, calls, started } = makeDeps({
      settings: { platformQuality: { youtube: '1080p', tiktok: '720p', instagram: '1080p', facebook: '1080p' } },
    });
    const result = await runQuickDownload(`Look at this! ${TIKTOK}`, deps);
    expect(result).toEqual({ ok: true, jobId: 'job1', quality: '720p' });
    expect(started[0]?.mediaUrl).toBe('https://backend/stream/720p');
    expect(calls).toEqual(['warm', 'resolve', 'start']);
  });

  test('falls back to the next best quality when the wanted one is missing', async () => {
    // wants 1080p (default), TikTok only has 720p and 576p
    const a = makeDeps();
    expect((await runQuickDownload(TIKTOK, a.deps)).ok).toBe(true);
    expect(a.started[0]?.quality).toBe('720p');

    // wants 480p, nothing that low: the closest above is used
    const b = makeDeps({
      settings: { platformQuality: { youtube: '1080p', tiktok: '480p', instagram: '1080p', facebook: '1080p' } },
    });
    await runQuickDownload(TIKTOK, b.deps);
    expect(b.started[0]?.quality).toBe('576p');
  });

  test('uses each platform\'s own setting', async () => {
    const settings = { platformQuality: { youtube: '360p', tiktok: '1080p', instagram: '1080p', facebook: '1080p' } } as const;
    const media = makeMedia(['1080p', '720p', '360p'], 'youtube');
    const { deps, started } = makeDeps({ settings, media });
    await runQuickDownload('https://youtu.be/dQw4w9WgXcQ', deps);
    expect(started[0]?.quality).toBe('360p');
  });

  test('audio only preference downloads the MP3 option', async () => {
    const { deps, started } = makeDeps({
      settings: { platformQuality: { youtube: '1080p', tiktok: 'audio', instagram: '1080p', facebook: '1080p' } },
    });
    await runQuickDownload(TIKTOK, deps);
    expect(started[0]?.format).toBe('mp3');
    expect(started[0]?.quality).toBe('audio');
  });

  test('text with no link is reported and nothing is resolved', async () => {
    const { deps, calls, failures } = makeDeps();
    const result = await runQuickDownload('just some words', deps);
    expect(result.ok).toBe(false);
    expect(result.ok === false && result.reason).toBe('no_link');
    expect(calls).toEqual([]);
    expect(failures.length).toBe(1);
  });

  test('a link from an unsupported site is reported', async () => {
    const { deps, calls, failures } = makeDeps();
    const result = await runQuickDownload('https://example.com/video/1', deps);
    expect(result.ok === false && result.reason).toBe('unsupported');
    expect(calls).toEqual([]);
    expect(failures.length).toBe(1);
  });

  test('a resolve error is passed on to the person', async () => {
    const { deps, failures } = makeDeps({
      resolve: async () => { throw { code: 'X', message: 'This video is private.' }; },
    });
    const result = await runQuickDownload(TIKTOK, deps);
    expect(result.ok === false && result.reason).toBe('resolve_failed');
    expect(failures).toEqual(['This video is private.']);
  });

  test('without gallery permission it stops with a clear message instead of failing later', async () => {
    const { deps, calls, failures } = makeDeps({ hasGalleryPermission: async () => false });
    const result = await runQuickDownload(TIKTOK, deps);
    expect(result.ok === false && result.reason).toBe('permission');
    expect(calls.includes('start')).toBe(false);
    expect(failures.length).toBe(1);
  });

  test('gallery permission is not needed when saving to the gallery is off', async () => {
    const { deps } = makeDeps({ settings: { saveToGallery: false }, hasGalleryPermission: async () => false });
    expect((await runQuickDownload(TIKTOK, deps)).ok).toBe(true);
  });

  test('a download that fails is reported with its reason', async () => {
    const { deps, failures } = makeDeps({
      waitForJob: async () => ({ state: 'FAILED', statusMessage: 'Failed', errorMessage: 'Not enough free storage.' }),
    });
    const result = await runQuickDownload(TIKTOK, deps);
    expect(result.ok === false && result.reason).toBe('download_failed');
    expect(failures).toEqual(['Not enough free storage.']);
  });

  test('a download the person cancelled is not reported as an error', async () => {
    const { deps, failures } = makeDeps({ waitForJob: async () => ({ state: 'CANCELLED', statusMessage: 'Cancelled' }) });
    const result = await runQuickDownload(TIKTOK, deps);
    expect(result.ok === false && result.reason).toBe('stopped');
    expect(failures).toEqual([]);
  });
});

describe('a lookup that fails', () => {
  const failing = (isRetryable: boolean) => async () => {
    throw { message: 'Server did not answer.', isRetryable };
  };

  test('is kept for later when waiting could help', async () => {
    const queued: string[] = [];
    const { deps } = makeDeps({
      resolve: failing(true),
      queueForRetry: async (url, _platform, quality) => { queued.push(`${url} ${quality}`); },
    });
    const result = await runQuickDownload(TIKTOK, deps);
    expect(result.ok === false && result.message).toContain('keep trying');
    expect(queued).toHaveLength(1);
  });

  test('is not kept when the video cannot be had', async () => {
    const queued: string[] = [];
    const { deps, failures } = makeDeps({
      resolve: failing(false),
      queueForRetry: async (url) => { queued.push(url); },
    });
    await runQuickDownload(TIKTOK, deps);
    expect(queued).toEqual([]);
    expect(failures).toEqual(['Server did not answer.']);
  });
});
