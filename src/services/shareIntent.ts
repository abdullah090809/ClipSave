import { requireNativeModule } from 'expo';

/**
 * Links shared to ClipSave from other apps (Android share sheet).
 * The native side lives in modules/clipsave-muxer (ClipSaveShareModule). It only exists in a
 * built APK, so every call here quietly does nothing in Expo Go or in an older build.
 */
interface ClipSaveShareNative {
  getInitialSharedText(): string | null;
  /** Tells the Android share receiver what to do with shared links. Missing in older builds. */
  setShareMode?(mode: string): void;
  startQueueService?(): boolean;
  isBatteryUnrestricted?(): boolean;
  openBatterySettings?(): void;
  addListener(eventName: 'onSharedText', listener: (event: { text?: string }) => void): { remove(): void };
}

let cached: ClipSaveShareNative | null | undefined;

function getNative(): ClipSaveShareNative | null {
  if (cached === undefined) {
    try {
      cached = requireNativeModule<ClipSaveShareNative>('ClipSaveShare');
    } catch {
      cached = null;
    }
  }
  return cached;
}

/**
 * Shared text is often "Watch this! https://..." and not just the link. Returns the first
 * http(s) link in it (without trailing punctuation), or the trimmed text if it has no link.
 */
export function extractSharedUrl(text: string | null | undefined): string | null {
  if (!text || typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/https?:\/\/[^\s]+/i);
  if (match) return match[0].replace(/[.,!?;:)>\]]+$/, '');
  return trimmed;
}

/** The link that opened the app from the share sheet, if any. Each share is returned once. */
export function getInitialSharedUrl(): string | null {
  try {
    return extractSharedUrl(getNative()?.getInitialSharedText());
  } catch {
    return null;
  }
}

/** Calls back when a link is shared while the app is already open. Returns an unsubscribe function. */
export function subscribeToSharedUrls(onUrl: (url: string) => void): () => void {
  try {
    const native = getNative();
    if (!native) return () => {};
    const subscription = native.addListener('onSharedText', (event) => {
      const url = extractSharedUrl(event?.text);
      if (url) onUrl(url);
    });
    return () => {
      try {
        subscription.remove();
      } catch {
        // already removed
      }
    };
  } catch {
    return () => {};
  }
}

/** Passes the "download in the background / open the app" choice to the Android share receiver. */
export function syncShareMode(mode: 'background' | 'open'): void {
  try {
    getNative()?.setShareMode?.(mode);
  } catch {
    // older build without the share receiver: nothing to tell
  }
}

/** Starts the Android service that keeps downloads going after the person leaves ClipSave. */
export function startQueueService(): void {
  try {
    getNative()?.startQueueService?.();
  } catch {
    // older build, or Android refused because the app is in the background
  }
}

/** True or false on Android builds that can tell; null where the question does not apply. */
export function isBatteryUnrestricted(): boolean | null {
  try {
    return getNative()?.isBatteryUnrestricted?.() ?? null;
  } catch {
    return null;
  }
}

export function openBatterySettings(): void {
  try {
    getNative()?.openBatterySettings?.();
  } catch {
    // no such screen on this phone
  }
}
