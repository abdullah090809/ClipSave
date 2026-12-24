package expo.modules.clipsavemuxer

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Hands links shared to ClipSave (Android share sheet, ACTION_SEND with text) over to JavaScript.
 *
 * React Native only passes ordinary deep links (ACTION_VIEW) to JS. The text of a share lives in the
 * intent extras, so without this module the app opens from the share sheet but never sees the link.
 *  - getInitialSharedText(): the share that started the app, or null.
 *  - "onSharedText" event: a share that arrives while the app is already running.
 */
class ClipSaveShareModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ClipSaveShare")

    Events("onSharedText")

    OnCreate {
      appContext.reactContext?.let { publishShareShortcut(it.applicationContext) }
    }

    // Keeps the download queue running after the person leaves the app.
    Function("startQueueService") {
      val context = appContext.reactContext?.applicationContext ?: return@Function false
      try {
        val service = Intent(context, ShareDownloadService::class.java)
          .setAction(ShareDownloadService.ACTION_RUN_QUEUE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(service)
        } else {
          context.startService(service)
        }
        true
      } catch (e: Throwable) {
        Log.w("ClipSaveShare", "Could not start the download service", e)
        false
      }
    }

    Function("isBatteryUnrestricted") {
      val context = appContext.reactContext
      if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
        true
      } else {
        val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        power.isIgnoringBatteryOptimizations(context.packageName)
      }
    }

    // Android's battery optimisation list; needs no extra permission.
    Function("openBatterySettings") {
      val context = appContext.reactContext
      if (context != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        context.startActivity(
          Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        )
      }
      Unit
    }

    Function("getInitialSharedText") {
      readSharedText(appContext.currentActivity?.intent)
    }

    // "background": shared links download without opening the app. "open": shared links open ClipSave.
    // Stored natively because the share receiver runs before any JavaScript does.
    Function("setShareMode") { mode: String ->
      val context = appContext.reactContext
      if (context != null) {
        val value = if (mode == SharePrefs.MODE_OPEN) SharePrefs.MODE_OPEN else SharePrefs.MODE_BACKGROUND
        context.getSharedPreferences(SharePrefs.FILE, android.content.Context.MODE_PRIVATE)
          .edit()
          .putString(SharePrefs.KEY_MODE, value)
          .apply()
      }
    }

    OnNewIntent { intent ->
      val text = readSharedText(intent)
      if (text != null) {
        sendEvent("onSharedText", mapOf("text" to text))
      }
    }
  }

  private fun readSharedText(intent: Intent?): String? {
    if (intent == null || intent.action != Intent.ACTION_SEND) return null
    val text = intent.getStringExtra(Intent.EXTRA_TEXT)
    if (text.isNullOrBlank()) return null
    // Hand each share over once, so reopening the screen does not paste it again.
    intent.removeExtra(Intent.EXTRA_TEXT)
    return text
  }
}
