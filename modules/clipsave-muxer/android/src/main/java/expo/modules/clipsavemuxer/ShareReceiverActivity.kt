package expo.modules.clipsavemuxer

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.widget.Toast

/** Where the "download in the background / open the app" choice is kept (set from the app's settings). */
internal object SharePrefs {
  const val FILE = "clipsave_share"
  const val KEY_MODE = "mode"
  const val MODE_BACKGROUND = "background"
  const val MODE_OPEN = "open"

  fun readMode(context: Context): String =
    context.getSharedPreferences(FILE, Context.MODE_PRIVATE).getString(KEY_MODE, MODE_BACKGROUND) ?: MODE_BACKGROUND
}

/**
 * The "ClipSave" entry in other apps' share sheets.
 *
 * It has no screen: it hands the shared link to [ShareDownloadService] and closes straight away, so the
 * person stays in the app they were sharing from (TikTok, YouTube, ...) while the video downloads.
 * If the person chose "open ClipSave" in Settings, or the download service cannot start, it opens
 * ClipSave with the link instead (the old behaviour).
 */
class ShareReceiverActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    try {
      handleShare(intent)
    } catch (e: Throwable) {
      Log.w(TAG, "Could not handle the shared link", e)
    } finally {
      finish()
    }
  }

  private fun handleShare(shareIntent: Intent?) {
    // Tells Android the shortcut was used, which helps it rank higher in the share sheet.
    publishShareShortcut(applicationContext)
    val text = if (shareIntent?.action == Intent.ACTION_SEND) shareIntent.getStringExtra(Intent.EXTRA_TEXT) else null
    if (text.isNullOrBlank() || !text.contains("http", ignoreCase = true)) {
      Toast.makeText(applicationContext, "ClipSave: no video link found in what you shared", Toast.LENGTH_SHORT).show()
      return
    }

    if (SharePrefs.readMode(this) == SharePrefs.MODE_OPEN || !startBackgroundDownload(text)) {
      openClipSave(text)
    }
  }

  private fun startBackgroundDownload(text: String): Boolean {
    return try {
      val service = Intent(this, ShareDownloadService::class.java)
      service.putExtra(ShareDownloadService.EXTRA_TEXT, text)
      service.putExtra(ShareDownloadService.EXTRA_SHARE_ID, java.util.UUID.randomUUID().toString())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        startForegroundService(service)
      } else {
        startService(service)
      }
      Toast.makeText(applicationContext, "ClipSave: downloading in the background", Toast.LENGTH_SHORT).show()
      true
    } catch (e: Throwable) {
      Log.w(TAG, "Could not start the background download", e)
      false
    }
  }

  /** Opens the app with the shared text, the way the share sheet used to. */
  private fun openClipSave(text: String) {
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
    val open = Intent(Intent.ACTION_SEND)
    open.component = launch.component
    open.type = "text/plain"
    open.putExtra(Intent.EXTRA_TEXT, text)
    open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    startActivity(open)
  }

  companion object {
    private const val TAG = "ClipSaveShare"
  }
}
