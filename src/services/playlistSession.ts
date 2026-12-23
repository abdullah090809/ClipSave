import { ResolvedPlaylist } from '../types';

/** The list being shown on the "choose videos" screen. Too big to pass in the screen's address. */
interface PlaylistSession {
  playlist: ResolvedPlaylist;
  quality: string;
}

let current: PlaylistSession | null = null;
let downloadStarted = false;

export function openPlaylistSession(session: PlaylistSession): void {
  current = session;
  downloadStarted = false;
}

export const getPlaylistSession = (): PlaylistSession | null => current;

export function finishPlaylistSession(): void {
  downloadStarted = true;
}

/** True once after videos were queued, so Home knows to clear its link field. */
export function takeDownloadStarted(): boolean {
  const started = downloadStarted;
  downloadStarted = false;
  return started;
}
