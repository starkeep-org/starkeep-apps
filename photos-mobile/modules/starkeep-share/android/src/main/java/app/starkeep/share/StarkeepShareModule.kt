package app.starkeep.share

import android.app.PendingIntent
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.os.Build
import android.service.chooser.ChooserAction
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

/** One file to share, as JavaScript names it. */
class ShareItemRecord : Record {
  @Field var recordId: String = ""
  @Field var uri: String = ""
  @Field var mimeType: String = ""
  @Field var displayName: String = ""
  @Field var sizeBytes: Double? = null
  @Field var previewUri: String? = null
  @Field var previewMimeType: String? = null
}

/** One of Photos' buttons in the share sheet's row. */
class ShareActionRecord : Record {
  @Field var id: String = ""
  @Field var label: String = ""
  /** `link` or `album`. */
  @Field var icon: String = ""
}

/**
 * Android's share sheet, with Photos' buttons and the strip of nearby photos.
 *
 * JavaScript makes every decision: which file each photo sends, which
 * neighbors the strip offers, which buttons the row shows. This module turns
 * those into the share intent and reports a pressed button back as an
 * `onAction` event with the record ids ticked at that moment.
 *
 * ## The extras, by Android version
 *
 * - 14 (API 34): `EXTRA_CHOOSER_CUSTOM_ACTIONS`, the row of Photos' buttons.
 * - 15 (API 35): `EXTRA_CHOOSER_ADDITIONAL_CONTENT_URI` and
 *   `EXTRA_CHOOSER_FOCUSED_ITEM_POSITION`, the strip. See [ShareProvider].
 *
 * Older versions ignore both, and the share sends the focused item alone.
 *
 * ## How a button press comes back
 *
 * Each button's `PendingIntent` opens this app's launch activity with the
 * button's id and the share's token. The share sheet closes, the activity
 * receives the intent, and [OnNewIntent] reads the selection from the session.
 */
class StarkeepShareModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("StarkeepShare")

    Events(ACTION_EVENT)

    Constants("sdkInt" to Build.VERSION.SDK_INT)

    AsyncFunction("share") { items: List<ShareItemRecord>, focused: Int, actions: List<ShareActionRecord>, title: String? ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val token =
        ShareSessions.shared.open(
          items.map {
            ShareSessions.Item(
              recordId = it.recordId,
              sourceUri = it.uri,
              mimeType = it.mimeType,
              displayName = it.displayName,
              sizeBytes = it.sizeBytes?.toLong(),
              previewUri = it.previewUri,
              previewMimeType = it.previewMimeType,
            )
          },
          focused,
        )
      val focusedUri = ShareProvider.itemUri(context.packageName, token, focused)
      val target =
        Intent(Intent.ACTION_SEND).apply {
          type = items[focused].mimeType
          putExtra(Intent.EXTRA_STREAM, focusedUri)
          clipData = ClipData.newRawUri(null, focusedUri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          // Every intent the share sheet derives from this one keeps the
          // token, which is how the provider finds the session on a
          // selection change.
          putExtra(EXTRA_SESSION, token)
        }
      val chooser = Intent.createChooser(target, title)
      if (Build.VERSION.SDK_INT >= 34 && actions.isNotEmpty()) {
        val row =
          actions.mapIndexed { index, action -> chooserAction(context, index, action, token) }.toTypedArray()
        chooser.putExtra(Intent.EXTRA_CHOOSER_CUSTOM_ACTIONS, row)
      }
      if (Build.VERSION.SDK_INT >= 35 && items.size > 1) {
        chooser.putExtra(
          Intent.EXTRA_CHOOSER_ADDITIONAL_CONTENT_URI,
          ShareProvider.itemsUri(context.packageName, token),
        )
        chooser.putExtra(Intent.EXTRA_CHOOSER_FOCUSED_ITEM_POSITION, focused)
      }
      start(context, chooser)
    }

    // The link's address, as text. "Send link" on the link screen.
    AsyncFunction("shareText") { text: String, title: String? ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val target =
        Intent(Intent.ACTION_SEND).apply {
          type = "text/plain"
          putExtra(Intent.EXTRA_TEXT, text)
        }
      start(context, Intent.createChooser(target, title))
    }

    // "Copy" on the link screen. Android 13 and later show their own
    // confirmation when something lands on the clipboard.
    Function("copyText") { text: String, label: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      clipboard.setPrimaryClip(ClipData.newPlainText(label, text))
    }

    OnNewIntent { intent ->
      val action = intent.getStringExtra(EXTRA_ACTION) ?: return@OnNewIntent
      val token = intent.getStringExtra(EXTRA_SESSION) ?: return@OnNewIntent
      // Read once: a later delivery of the same intent fires nothing.
      intent.removeExtra(EXTRA_ACTION)
      intent.removeExtra(EXTRA_SESSION)
      val recordIds = ShareSessions.shared.selectedRecordIds(token) ?: return@OnNewIntent
      sendEvent(ACTION_EVENT, mapOf("action" to action, "recordIds" to recordIds))
    }
  }

  private fun start(context: Context, chooser: Intent) {
    val activity = appContext.currentActivity
    if (activity != null) {
      activity.startActivity(chooser)
    } else {
      context.startActivity(chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
  }

  private fun chooserAction(context: Context, index: Int, action: ShareActionRecord, token: String): ChooserAction {
    val launch =
      (context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent())
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        .putExtra(EXTRA_ACTION, action.id)
        .putExtra(EXTRA_SESSION, token)
    // One request code per button, so each button keeps its own extras.
    val pending =
      PendingIntent.getActivity(
        context,
        REQUEST_CODE_BASE + index,
        launch,
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    val icon =
      Icon.createWithResource(
        context,
        if (action.icon == "album") R.drawable.starkeep_share_album else R.drawable.starkeep_share_link,
      )
    return ChooserAction.Builder(icon, action.label, pending).build()
  }

  companion object {
    const val ACTION_EVENT = "onAction"
    const val EXTRA_ACTION = "app.starkeep.share.ACTION"
    const val EXTRA_SESSION = "app.starkeep.share.SESSION"
    private const val REQUEST_CODE_BASE = 0x5a00
  }
}
