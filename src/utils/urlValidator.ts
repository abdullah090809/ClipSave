import { SupportedPlatform } from '../types';

export interface UrlValidationResult {
  isValid: boolean;
  normalizedUrl?: string;
  errorMessage?: string;
  extractedUrlsCount?: number;
  platform?: SupportedPlatform;
  isShort?: boolean;
}

// Strict allowlist of legitimate TikTok hostnames
export const ALLOWED_TIKTOK_HOSTS = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
  'v.douyin.com',
]);

// Strict allowlist of legitimate YouTube hostnames
export const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'music.youtube.com',
]);

// Future platforms
export const ALLOWED_INSTAGRAM_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
  'ddinstagram.com',
]);

export const ALLOWED_FACEBOOK_HOSTS = new Set([
  'facebook.com',
  'www.facebook.com',
  'm.facebook.com',
  'fb.watch',
  'web.facebook.com',
  'fb.com',
]);

const MAX_URL_LENGTH = 2048;

/**
 * Fast client-side platform detection from a raw text or URL.
 * Used for instant UI feedback (showing platform badge/icon while typing).
 */
export function detectPlatform(rawInput: string): { platform: SupportedPlatform; isShort?: boolean } {
  if (!rawInput || typeof rawInput !== 'string') {
    return { platform: 'generic' };
  }

  const trimmed = rawInput.trim();
  const lower = trimmed.toLowerCase();

  // YouTube detection
  if (
    lower.includes('youtube.com') ||
    lower.includes('youtu.be') ||
    lower.includes('music.youtube.com')
  ) {
    const isShort = lower.includes('/shorts/');
    return { platform: 'youtube', isShort };
  }

  // TikTok detection
  if (
    lower.includes('tiktok.com') ||
    lower.includes('douyin.com')
  ) {
    return { platform: 'tiktok' };
  }

  // Instagram detection
  if (
    lower.includes('instagram.com') ||
    lower.includes('instagr.am') ||
    lower.includes('ddinstagram.com')
  ) {
    const isShort = lower.includes('/reel/') || lower.includes('/reels/');
    return { platform: 'instagram', isShort };
  }

  // Facebook detection
  if (
    lower.includes('facebook.com') ||
    lower.includes('fb.watch') ||
    lower.includes('fb.com')
  ) {
    const isShort =
      lower.includes('/reel/') ||
      lower.includes('/reels/') ||
      lower.includes('/share/r/');
    return { platform: 'facebook', isShort };
  }

  return { platform: 'generic' };
}

export interface PlaylistLink {
  platform: 'tiktok' | 'youtube';
  url: string;
  /** The link also points at one video in the list (youtube.com/watch?v=...&list=...). */
  hasVideo: boolean;
}

/**
 * Recognises a TikTok collection or YouTube playlist link. Returns null for anything else.
 * TikTok short links (vm.tiktok.com) do not show where they lead; the server reports those.
 */
export function detectPlaylist(rawInput: string): PlaylistLink | null {
  if (!rawInput || typeof rawInput !== 'string' || rawInput.length > MAX_URL_LENGTH) return null;
  const trimmed = rawInput.trim();
  const links = trimmed.match(/https?:\/\/[^\s]+/gi);
  if (links && links.length > 1) return null;
  const candidate = (links?.[0] ?? `https://${trimmed}`).replace(/[.,!?;:)>\]]+$/, '');

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || (parsed.port && parsed.port !== '80' && parsed.port !== '443')) return null;
  const hostname = parsed.hostname.toLowerCase();

  if (ALLOWED_YOUTUBE_HOSTS.has(hostname)) {
    const listId = parsed.searchParams.get('list');
    if (!listId) return null;
    const isVideo =
      (hostname === 'youtu.be' && parsed.pathname.length > 1) ||
      (parsed.pathname.startsWith('/watch') && parsed.searchParams.has('v'));
    if (!isVideo && parsed.pathname.replace(/\/$/, '') !== '/playlist') return null;
    // Endless Mixes (RD...) and personal lists such as Watch later cannot be opened: keep to the video.
    if (isVideo && (listId.startsWith('RD') || ['WL', 'LL', 'LM', 'HL'].includes(listId))) return null;
    return {
      platform: 'youtube',
      url: `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
      hasVideo: isVideo,
    };
  }

  if (ALLOWED_TIKTOK_HOSTS.has(hostname) && /^\/@[\w.-]+\/collection\/[^/]+-\d+\/?$/.test(parsed.pathname)) {
    return { platform: 'tiktok', url: `https://www.tiktok.com${parsed.pathname}`, hasVideo: false };
  }
  return null;
}

/**
 * Validates any supported media URL (YouTube Shorts, YouTube Videos, TikTok).
 * Cleanly extensible for upcoming Instagram and Facebook support.
 */
export function validateMediaUrl(rawInput: string): UrlValidationResult {
  if (!rawInput || typeof rawInput !== 'string') {
    return { isValid: false, errorMessage: 'Please enter or paste a valid video link.' };
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { isValid: false, errorMessage: 'Please enter or paste a valid video link.' };
  }

  if (trimmed.length > MAX_URL_LENGTH) {
    return { isValid: false, errorMessage: 'Input is too long. Please provide a standard URL.' };
  }

  // Check for ASCII control characters
  if (/[\x00-\x1F\x7F]/.test(trimmed)) {
    return { isValid: false, errorMessage: 'Input contains invalid control characters.' };
  }

  // Regex to detect candidate URLs in text
  const urlRegex = /https?:\/\/[^\s]+/gi;
  const matches = trimmed.match(urlRegex);

  if (matches && matches.length > 1) {
    return {
      isValid: false,
      extractedUrlsCount: matches.length,
      errorMessage: `Multiple links found (${matches.length}). Please paste only one link at a time.`,
    };
  }

  let candidate = trimmed;
  if (matches && matches.length === 1) {
    candidate = matches[0]!;
    // Clean any trailing punctuation attached from surrounding sentence (e.g. . , ! ? ) ] >)
    candidate = candidate.replace(/[.,!?;:)>\]]+$/, '');
  } else if (!candidate.startsWith('http://') && !candidate.startsWith('https://')) {
    // If user entered without protocol, test if adding https:// makes a valid URL
    candidate = `https://${candidate.replace(/[.,!?;:)>\]]+$/, '')}`;
  }

  try {
    const parsed = new URL(candidate);

    // Reject non-http(s) schemes immediately
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { isValid: false, errorMessage: 'Only HTTPS and HTTP links are supported.' };
    }

    // Reject URLs with embedded credentials (user:pass@host)
    if (parsed.username || parsed.password) {
      return { isValid: false, errorMessage: 'URLs with embedded credentials are not permitted.' };
    }

    // Reject non-standard ports
    if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
      return { isValid: false, errorMessage: 'Non-standard network ports are not permitted.' };
    }

    const hostname = parsed.hostname.toLowerCase();

    // Check Instagram
    if (ALLOWED_INSTAGRAM_HOSTS.has(hostname)) {
      const pathname = parsed.pathname;
      const isReel = pathname.startsWith('/reel/') || pathname.startsWith('/reels/');
      const isPost = pathname.startsWith('/p/');
      const isTv = pathname.startsWith('/tv/');
      const isShare = pathname.startsWith('/share/');

      if (!isReel && !isPost && !isTv && !isShare && pathname.length <= 1) {
        return {
          isValid: false,
          platform: 'instagram',
          errorMessage: 'Please provide a link to a specific Instagram Reel or Post (e.g. instagram.com/reel/...).',
        };
      }

      // Strip tracking query parameters like igsh, utm_source, etc.
      const trackingParams = ['igsh', 'utm_source', 'utm_medium', 'utm_campaign', 'fbclid', 'gclid'];
      trackingParams.forEach((p) => parsed.searchParams.delete(p));

      return {
        isValid: true,
        normalizedUrl: parsed.toString(),
        extractedUrlsCount: 1,
        platform: 'instagram',
        isShort: isReel,
      };
    }

    // Check Facebook
    if (ALLOWED_FACEBOOK_HOSTS.has(hostname)) {
      const pathname = parsed.pathname;
      const isFbWatchHost = hostname === 'fb.watch' && pathname.length > 1;
      const isReel = pathname.startsWith('/reel/') || pathname.startsWith('/reels/') || pathname.startsWith('/share/r/');
      const isWatch = (pathname.startsWith('/watch') || pathname.startsWith('/watch/')) && parsed.searchParams.has('v');
      const isVideo = pathname.includes('/videos/') || pathname.startsWith('/share/v/');
      const isPhpVideo = pathname.startsWith('/video.php') && parsed.searchParams.has('v');

      if (!isFbWatchHost && !isReel && !isWatch && !isVideo && !isPhpVideo && pathname.length <= 1) {
        return {
          isValid: false,
          platform: 'facebook',
          errorMessage: 'Please provide a link to a specific Facebook Video, Reel, or Watch link (e.g. facebook.com/reel/...).',
        };
      }

      // Strip Facebook tracking parameters
      const trackingParams = ['ref', 'sfnsn', 'mibextid', 'fbclid', 'utm_source', 'utm_medium', 'utm_campaign', 'gclid'];
      trackingParams.forEach((p) => parsed.searchParams.delete(p));

      return {
        isValid: true,
        normalizedUrl: parsed.toString(),
        extractedUrlsCount: 1,
        platform: 'facebook',
        isShort: isReel,
      };
    }

    // Check YouTube
    const isYouTube = ALLOWED_YOUTUBE_HOSTS.has(hostname);
    if (isYouTube) {
      const pathname = parsed.pathname;
      const isShort = pathname.startsWith('/shorts/');
      const isWatch = (pathname === '/watch' || pathname.startsWith('/watch/')) && parsed.searchParams.has('v');
      const isYouTuBe = hostname === 'youtu.be' && pathname.length > 1;
      const isEmbed = pathname.startsWith('/embed/');
      const isLive = pathname.startsWith('/live/');

      if (!isShort && !isWatch && !isYouTuBe && !isEmbed && !isLive) {
        return {
          isValid: false,
          platform: 'youtube',
          errorMessage: 'Please provide a link to a specific YouTube video or Short (e.g. youtube.com/watch?v=... or youtube.com/shorts/...).',
        };
      }

      // Clean tracking parameters while preserving 'v' and 't'
      const trackingParams = ['utm_source', 'utm_medium', 'utm_campaign', 'si', 'feature', 'fbclid', 'gclid'];
      trackingParams.forEach((p) => parsed.searchParams.delete(p));

      return {
        isValid: true,
        normalizedUrl: parsed.toString(),
        extractedUrlsCount: 1,
        platform: 'youtube',
        isShort,
      };
    }

    // Check TikTok
    const isTikTok = ALLOWED_TIKTOK_HOSTS.has(hostname);
    if (isTikTok) {
      // Path check: must point to a video or share link
      if (!parsed.pathname || parsed.pathname === '/') {
        return { isValid: false, errorMessage: 'URL must point to a specific video or share link.' };
      }

      // Strip aggressive tracking query parameters
      const trackingParams = ['utm_source', 'utm_medium', 'utm_campaign', 'fbclid', 'gclid'];
      trackingParams.forEach((p) => parsed.searchParams.delete(p));

      return {
        isValid: true,
        normalizedUrl: parsed.toString(),
        extractedUrlsCount: 1,
        platform: 'tiktok',
      };
    }

    return {
      isValid: false,
      errorMessage: 'Unsupported domain. Please provide a valid YouTube, TikTok, Instagram, or Facebook link.',
    };
  } catch {
    return { isValid: false, errorMessage: 'The link is malformed or invalid.' };
  }
}

/**
 * Backward-compatible helper for existing TikTok URL verification.
 */
export function extractAndValidateTikTokUrl(rawInput: string): UrlValidationResult {
  const result = validateMediaUrl(rawInput);
  if (!result.isValid) {
    // If it was rejected because it's not a TikTok domain, preserve exact legacy message
    if (result.errorMessage && result.errorMessage.includes('Unsupported domain')) {
      return {
        isValid: false,
        errorMessage: 'Not a supported TikTok domain. Only official TikTok video links (e.g. tiktok.com, vm.tiktok.com) are accepted.',
      };
    }
    return result;
  }

  // If valid media URL but from another platform, reject for TikTok-only callers
  if (result.platform && result.platform !== 'tiktok') {
    return {
      isValid: false,
      errorMessage: 'Not a supported TikTok domain. Only official TikTok video links (e.g. tiktok.com, vm.tiktok.com) are accepted.',
    };
  }

  return result;
}
