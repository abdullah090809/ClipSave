import { readTikTokCollectionOnDevice } from './tiktokCollectionLocal';
import { displayTitle, totalDurationLabel } from '../utils/playlistDisplay';

const FULL = 'https://www.tiktok.com/@vegitobluemui/collection/JJS%20moves-7707681396971244296';
const item = (id: number) => ({
  id: String(id), desc: `Clip ${id}`, author: { uniqueId: 'maker', nickname: 'Maker' },
  video: { duration: 72, cover: 'https://c/cover', zoomCover: { '480': 'https://c/480' } },
});

describe('readTikTokCollectionOnDevice', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  test('follows the short link and reads every page', async () => {
    const urls: string[] = [];
    globalThis.fetch = jest.fn(async (url: string) => {
      urls.push(url);
      if (url.includes('vt.tiktok.com')) return { url: `${FULL}?_d=abc` };
      const first = url.includes('cursor=0&');
      return { url, json: async () => ({ hasMore: first, itemList: first ? [item(1), item(2)] : [item(2), item(3)] }) };
    }) as any;
    const list = await readTikTokCollectionOnDevice('https://vt.tiktok.com/ZS9aW8FpCs2k7-peNAl/');
    expect(list).toMatchObject({ title: 'JJS moves', platform: 'tiktok', truncated: false });
    expect(list.videos.map((v) => v.id)).toEqual(['1', '2', '3']);
    expect(list.videos[0]).toMatchObject({ url: 'https://www.tiktok.com/@maker/video/1', thumbnailUrl: 'https://c/480', durationSeconds: 72 });
    expect(urls[1]).toContain('collectionId=7707681396971244296');
  });

  test('refuses a link that is not a collection', async () => {
    globalThis.fetch = jest.fn(async () => ({ url: 'https://www.tiktok.com/@maker/video/1' })) as any;
    await expect(readTikTokCollectionOnDevice('https://vt.tiktok.com/x/')).rejects.toThrow('Not a TikTok collection');
  });
});

test('displayTitle drops hashtags unless there is nothing else', () => {
  expect(displayTitle('Mahito moveset #roblox #jjs ')).toBe('Mahito moveset');
  expect(displayTitle('#roblox #jjs')).toBe('#roblox #jjs');
  expect(displayTitle('🔥 #roblox')).toBe('🔥 #roblox');
});

test('totalDurationLabel', () => {
  expect(totalDurationLabel([{ durationSeconds: 72 }, {}])).toBe('1 min');
  expect(totalDurationLabel([{ durationSeconds: 4320 }])).toBe('1 h 12 min');
  expect(totalDurationLabel([{}])).toBe('');
});
