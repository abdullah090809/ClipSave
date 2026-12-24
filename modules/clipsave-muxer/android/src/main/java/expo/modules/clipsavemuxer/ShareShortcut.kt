package expo.modules.clipsavemuxer

import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat

/** Must match the category in res/xml/clipsave_share_targets.xml. */
private const val SHARE_CATEGORY = "expo.modules.clipsavemuxer.category.SHARE_LINK"

/**
 * Offers ClipSave as a direct target in the upper row of Android's share sheet. Android and the phone
 * maker decide whether and where it is shown.
 */
internal fun publishShareShortcut(context: Context) {
  try {
    val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
    val shortcut = ShortcutInfoCompat.Builder(context, "clipsave_share_link")
      .setShortLabel("Download")
      .setLongLabel("Download with ClipSave")
      .setIcon(IconCompat.createWithResource(context, context.applicationInfo.icon))
      .setIntent(Intent(Intent.ACTION_VIEW).setComponent(open.component))
      .setCategories(setOf(SHARE_CATEGORY))
      .setLongLived(true)
      .build()
    ShortcutManagerCompat.pushDynamicShortcut(context, shortcut)
  } catch (e: Throwable) {
    Log.w("ClipSaveShare", "Could not publish the share shortcut", e)
  }
}
