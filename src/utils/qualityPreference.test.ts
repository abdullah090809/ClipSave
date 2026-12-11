import type { MediaFormatOption } from '../types';
import {
  defaultPlatformQuality,
  isQualityPreference,
  pickFormatForPreference,
  preferredQualityFor,
  qualityHeight,
} from './qualityPreference';

function video(quality: string): MediaFormatOption {
  return { id: quality, label: quality, quality, extension: 'mp4', isVideo: true, mediaUrl: `https://x/${quality}` };
}
const AUDIO: MediaFormatOption = {
  id: 'audio', label: 'Audio Only (MP3)', quality: 'audio', extension: 'mp3', isVideo: false, mediaUrl: 'https://x/a',
};
const ladder = [video('1080p'), video('720p'), video('360p'), AUDIO];

describe('qualityPreference', () => {
  test('qualityHeight reads resolutions and ignores everything else', () => {
    expect(qualityHeight('1080p')).toBe(1080);
    expect(qualityHeight('576p')).toBe(576);
    expect(qualityHeight('1080p60')).toBe(1080);
    expect(qualityHeight('2160p')).toBe(2160);
    expect(qualityHeight('audio')).toBe(0);
    expect(qualityHeight('best')).toBe(0);
    expect(qualityHeight(undefined)).toBe(0);
  });

  test('picks the exact quality when it exists', () => {
    expect(pickFormatForPreference(ladder, '720p')?.id).toBe('720p');
    expect(pickFormatForPreference(ladder, '1080p')?.id).toBe('1080p');
  });

  test('falls back to the next best quality below when the wanted one is missing', () => {
    const formats = [video('720p'), video('360p'), AUDIO];
    expect(pickFormatForPreference(formats, '1080p')?.id).toBe('720p');
    expect(pickFormatForPreference(formats, '480p')?.id).toBe('360p');
    // 576p is a real size TikTok videos have; wanting 720p gets the closest below
    expect(pickFormatForPreference([video('576p'), video('540p')], '720p')?.id).toBe('576p');
  });

  test('takes the closest quality above when everything is higher than asked for', () => {
    expect(pickFormatForPreference([video('1080p'), video('720p')], '360p')?.id).toBe('720p');
  });

  test('best takes the highest, regardless of list order', () => {
    expect(pickFormatForPreference([video('360p'), video('1080p'), AUDIO], 'best')?.id).toBe('1080p');
  });

  test('audio picks the audio format, or the best video when there is none', () => {
    expect(pickFormatForPreference(ladder, 'audio')?.id).toBe('audio');
    expect(pickFormatForPreference([video('720p'), video('360p')], 'audio')?.id).toBe('720p');
  });

  test('a video quality never picks the audio-only format', () => {
    expect(pickFormatForPreference(ladder, '360p')?.id).toBe('360p');
    expect(pickFormatForPreference([AUDIO], '720p')?.id).toBe('audio');
  });

  test('a lone "Best available" format with no known height is used', () => {
    expect(pickFormatForPreference([video('best'), AUDIO], '1080p')?.id).toBe('best');
  });

  test('returns null with no formats', () => {
    expect(pickFormatForPreference([], '720p')).toBeNull();
    expect(pickFormatForPreference(undefined, '720p')).toBeNull();
  });

  test('preferredQualityFor uses the platform setting, then the old default', () => {
    const settings = {
      defaultQuality: '480p',
      platformQuality: { ...defaultPlatformQuality('1080p'), tiktok: '720p' as const },
    };
    expect(preferredQualityFor(settings, 'tiktok')).toBe('720p');
    expect(preferredQualityFor(settings, 'YouTube')).toBe('1080p');
    expect(preferredQualityFor(settings, 'generic')).toBe('480p');
    expect(preferredQualityFor(settings, undefined)).toBe('480p');
  });

  test('isQualityPreference only accepts known values', () => {
    expect(isQualityPreference('best')).toBe(true);
    expect(isQualityPreference('4k')).toBe(false);
    expect(isQualityPreference(720)).toBe(false);
  });
  test('"best" takes a resolution above 1080p when the video has one', () => {
    const fourK = [video('2160p'), video('1440p'), video('1080p'), video('720p'), AUDIO];
    expect(pickFormatForPreference(fourK, 'best')?.quality).toBe('2160p');
    expect(pickFormatForPreference(fourK, '1080p')?.quality).toBe('1080p');
  });

  test('YouTube 60fps options count at their resolution', () => {
    const yt = [video('1080p60'), video('720p'), video('720p60'), AUDIO];
    expect(pickFormatForPreference(yt, 'best')?.quality).toBe('1080p60');
    expect(pickFormatForPreference(yt, '1080p')?.quality).toBe('1080p60');
    expect(pickFormatForPreference(yt, '720p')?.quality).toBe('720p');
  });
});
