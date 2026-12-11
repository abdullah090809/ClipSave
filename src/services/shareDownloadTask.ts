import { quickDownloadFromSharedText } from './quickDownload';

/**
 * Background task started by the Android share receiver (ShareDownloadService.kt) with the text that
 * was shared. Registered in index.js. It never throws: the service stops when this finishes.
 */
export async function shareDownloadTask(data?: { text?: string }): Promise<void> {
  try {
    await quickDownloadFromSharedText(data?.text);
  } catch (err) {
    console.warn('Background share download failed:', err);
  }
}
