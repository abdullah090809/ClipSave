export type DownloadState =
  | 'QUEUED'
  | 'RESOLVING'
  | 'READY'
  | 'DOWNLOADING'
  | 'PAUSED'
  | 'FINALIZING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

export type SupportedPlatform =
  | 'tiktok'
  | 'youtube'
  | 'instagram'
  | 'facebook'
  | 'generic';

export interface MediaFormatOption {
  id: string; // e.g. '1080p', '720p', '480p', '360p', 'audio'
  label: string; // e.g. '1080p Full HD', '720p HD', '360p SD', 'Audio Only (MP3)'
  quality: string; // '1080p' | '720p' | '480p' | '360p' | 'audio'
  extension: string; // 'mp4' | 'mp3' | 'm4a'
  isVideo: boolean;
  mediaUrl: string;
  /** Separate audio stream to download and join with `mediaUrl` (YouTube HD formats). */
  audioUrl?: string | undefined;
  estimatedSizeBytes?: number | undefined;
  note?: string | undefined;
}

export interface ResolvedMedia {
  id: string;
  sourceUrl: string;
  platform?: SupportedPlatform | string | undefined;
  title: string;
  author: string;
  authorUsername?: string | undefined;
  durationSeconds?: number | undefined;
  thumbnailUrl?: string | undefined;
  mediaUrl: string;
  /** Separate audio stream to download and join with `mediaUrl` (YouTube HD formats). */
  audioUrl?: string | undefined;
  directMediaUrl?: string | undefined;
  httpHeaders?: Record<string, string> | undefined;
  estimatedSizeBytes?: number | undefined;
  format: string; // 'mp4' | 'mp3' | 'm4a'
  quality?: string | undefined; // '1080p' | '720p' | '360p' | 'audio'
  availableFormats?: MediaFormatOption[] | undefined;
  expiresAt?: string | undefined; // ISO date string
  isCleanSourceVerified: boolean;
}

export interface DownloadJob {
  id: string;
  sourceUrl: string;
  media: ResolvedMedia;
  state: DownloadState;
  bytesDownloaded: number;
  totalBytes?: number | undefined;
  speedBytesPerSecond?: number | undefined;
  statusMessage: string;
  errorMessage?: string | undefined;
  isRetryable?: boolean | undefined;
  retryCount: number;
  supportsResume: boolean;
  tempFilePath?: string | undefined;
  finalFileUri?: string | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface HistoryItem {
  id: string;
  sourceUrl: string;
  platform?: SupportedPlatform | string | undefined;
  format?: string | undefined;
  quality?: string | undefined;
  title: string;
  author: string;
  thumbnailUrl?: string | undefined;
  fileUri: string;
  fileSizeBytes?: number | undefined;
  durationSeconds?: number | undefined;
  savedAt: string;
  fileExists: boolean;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export type ColorPalette = 'warm_light' | 'midnight' | 'sage' | 'ocean' | 'plum' | 'mocha' | 'frost' | 'oled';

export type AccentColor =
  | 'coral' | 'blue' | 'violet' | 'green' | 'amber'
  | 'teal' | 'sky' | 'indigo' | 'pink' | 'orange';

export type StartupAnimationMode = 'off' | 'subtle' | 'standard';

export type DefaultQualityPreference = '1080p' | '720p' | '360p' | 'audio';

/**
 * What quality to download for a platform. A number means "this quality, or the next best one
 * below it if the video does not have it"; 'best' takes the highest available.
 */
export type QualityPreference = 'best' | '1080p' | '720p' | '480p' | '360p' | 'audio';

/** Platforms that get their own quality setting. */
export type QuickPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook';

export type PlatformQualitySettings = Record<QuickPlatform, QualityPreference>;

/** What happens when a link is shared to ClipSave from another app (Android). */
export type ShareMode = 'background' | 'open';

export interface AppSettings {
  themeMode: ThemeMode;
  palette: ColorPalette;
  accentColor: AccentColor;
  startupAnimation: StartupAnimationMode;
  defaultQuality?: DefaultQualityPreference | string | undefined;
  /** Preferred quality per platform. Used for shared links and for the Get video screen. */
  platformQuality: PlatformQualitySettings;
  /** 'background': shared links download without opening ClipSave. 'open': open the app with the link. */
  shareMode: ShareMode;
  autoDownloadOnResolve: boolean;
  saveToGallery: boolean;
  wifiOnly: boolean;
  maxConcurrentDownloads: number;
  useMockResolver: boolean;
  backendBaseUrl: string;
  enableLaunchAnimation?: boolean;
}

export interface ResolveError {
  code: string;
  message: string;
  isRetryable: boolean;
  status?: number | undefined;
}
