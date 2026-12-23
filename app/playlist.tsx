import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { PlaylistPicker } from '../src/components/PlaylistPicker';
import { ConfirmDialog } from '../src/components/ConfirmDialog';
import { startBatchDownload } from '../src/services/downloadEngine';
import { ensureMediaLibraryPermissions } from '../src/services/mediaManager';
import { finishPlaylistSession, getPlaylistSession } from '../src/services/playlistSession';
import { PlaylistVideo } from '../src/types';

/** Choose which videos of a playlist or collection to download. Opened from Home. */
export default function PlaylistScreen() {
  const router = useRouter();
  const [session] = useState(getPlaylistSession);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [needsPermission, setNeedsPermission] = useState<{ videos: PlaylistVideo[]; quality: string } | null>(null);

  // Android can reopen the app on this screen after closing it. The list is gone by then.
  if (!session) return <Redirect href="/" />;

  const queue = async (videos: PlaylistVideo[], quality: string) => {
    setBusy(true);
    try {
      await startBatchDownload(videos, session.playlist.platform, quality);
      finishPlaylistSession();
      router.dismissTo('/(tabs)/queue');
    } catch {
      setBusy(false);
      setFailed(true);
    }
  };

  const handleDownload = async (videos: PlaylistVideo[], quality: string) => {
    if (await ensureMediaLibraryPermissions().catch(() => false)) await queue(videos, quality);
    else setNeedsPermission({ videos, quality });
  };

  return (
    <>
      <PlaylistPicker
        playlist={session.playlist}
        initialQuality={session.quality}
        busy={busy}
        onDownload={handleDownload}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      />
      <ConfirmDialog
        visible={!!needsPermission}
        title="Gallery Permission Needed"
        message="ClipSave needs access to your media library to save downloaded videos to your device Gallery album. You can still download directly to app storage."
        icon="images-outline"
        cancelText="Cancel"
        confirmText="Download Anyway"
        onCancel={() => setNeedsPermission(null)}
        onConfirm={() => {
          const batch = needsPermission;
          setNeedsPermission(null);
          if (batch) queue(batch.videos, batch.quality);
        }}
      />
      <ConfirmDialog
        visible={failed}
        title="Download Error"
        message="Could not start the downloads. Please try again."
        icon="alert-circle"
        cancelText={null}
        confirmText="Got it"
        onConfirm={() => setFailed(false)}
      />
    </>
  );
}
