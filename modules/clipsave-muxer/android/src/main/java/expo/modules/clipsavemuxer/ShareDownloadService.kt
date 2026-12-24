package expo.modules.clipsavemuxer

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.PowerManager
import android.util.Log
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import java.util.concurrent.atomic.AtomicInteger

/**
 * Downloads a shared link without opening ClipSave.
 *
 * Started by [ShareReceiverActivity]. It runs as a foreground service (Android requires a visible
 * notification for work that continues in the background) and starts the "ClipSaveShareDownload" task in
 * JavaScript (registered in index.js), which wakes the server, resolves the link, picks the quality chosen
 * in Settings for that platform and downloads the video. The service stops when every started task is done.
 */
class ShareDownloadService : HeadlessJsTaskService() {
  private val runningTasks = AtomicInteger(0)
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Must happen within a few seconds of startForegroundService().
    try {
      enterForeground()
    } catch (e: Throwable) {
      // Android can refuse when it restarts the service while the app is in the background.
      Log.w(TAG, "Could not enter the foreground", e)
      stopSelf()
      return START_NOT_STICKY
    }
    if (flags and START_FLAG_REDELIVERY != 0) intent?.putExtra(EXTRA_REDELIVERED, true)
    return super.onStartCommand(intent, flags, startId)
  }

  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? {
    val text = intent?.getStringExtra(EXTRA_TEXT)
    if (text.isNullOrBlank() && intent?.action != ACTION_RUN_QUEUE) {
      stopWhenIdle()
      return null
    }
    runningTasks.incrementAndGet()
    val data = Arguments.createMap()
    if (!text.isNullOrBlank()) data.putString("text", text)
    intent?.getStringExtra(EXTRA_SHARE_ID)?.let { data.putString("shareId", it) }
    data.putBoolean("redelivered", intent?.getBooleanExtra(EXTRA_REDELIVERED, false) == true)
    // timeout 0: no limit here. The JavaScript side gives up on a download by itself after a while.
    return HeadlessJsTaskConfig(TASK_NAME, data, 0, true)
  }

  override fun onHeadlessJsTaskFinish(taskId: Int) {
    // Not calling super: it would stop the service even if another shared link is still downloading.
    runningTasks.decrementAndGet()
    stopWhenIdle()
  }

  /** Android 15 ends this kind of service after its daily time limit; not stopping would crash. */
  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  override fun onDestroy() {
    try {
      wakeLock?.let { if (it.isHeld) it.release() }
    } catch (e: Throwable) {
      Log.w(TAG, "Could not release the wake lock", e)
    }
    wakeLock = null
    super.onDestroy()
  }

  private fun stopWhenIdle() {
    if (runningTasks.get() > 0) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(Service.STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
  }

  private fun enterForeground() {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    val builder: Notification.Builder
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(
        NotificationChannel(CHANNEL_ID, "Background downloads", NotificationManager.IMPORTANCE_LOW)
      )
      builder = Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      builder = Notification.Builder(this)
    }
    val notification = builder
      .setContentTitle("ClipSave")
      .setContentText("Downloading in the background")
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setOngoing(true)
      .build()

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }

    if (wakeLock?.isHeld != true) {
      val power = getSystemService(Context.POWER_SERVICE) as PowerManager
      val lock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ClipSave:ShareDownload")
      lock.setReferenceCounted(false)
      // Released when the service stops; the timeout is only a safety net.
      lock.acquire(6L * 60L * 60L * 1000L)
      wakeLock = lock
    }
  }

  companion object {
    const val EXTRA_TEXT = "text"
    const val EXTRA_SHARE_ID = "shareId"
    private const val EXTRA_REDELIVERED = "redelivered"
    /** Start with no link, only to keep the download queue going. */
    const val ACTION_RUN_QUEUE = "expo.modules.clipsavemuxer.RUN_QUEUE"
    /** Must match the name registered with AppRegistry.registerHeadlessTask in index.js. */
    const val TASK_NAME = "ClipSaveShareDownload"
    private const val CHANNEL_ID = "clipsave_background_downloads"
    private const val NOTIFICATION_ID = 7421
    private const val TAG = "ClipSaveShare"
  }
}
