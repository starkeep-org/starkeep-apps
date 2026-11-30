package app.starkeep.share

import android.content.ClipDescription
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.content.res.AssetFileDescriptor
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/**
 * The files a share offers, and the strip of nearby photos in Android's share
 * sheet.
 *
 * ## What the share sheet asks
 *
 * Android 15 added `EXTRA_CHOOSER_ADDITIONAL_CONTENT_URI`. The share sheet
 * queries that URI for a cursor of item URIs, in the column
 * `AdditionalContentContract.Columns.URI`, with the focused row's position in
 * the cursor's extras under `CursorExtraKeys.POSITION`. When the person ticks
 * or unticks an item, the sheet calls `onSelectionChanged` with the updated
 * share intent under `Intent.EXTRA_INTENT`.
 *
 * ## What the receiving app reads
 *
 * Each item URI opens the item's file read-only: a stand-in in this app's
 * storage, or a video original in the media store. The file itself never
 * moves and nothing is written. `OpenableColumns` give the receiving app a
 * name and a size, which messaging apps show.
 *
 * Exported, and every path needs a session token; see [ShareSessions].
 */
class ShareProvider : ContentProvider() {
  private val sessions get() = ShareSessions.shared

  override fun onCreate(): Boolean = true

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    selection: String?,
    selectionArgs: Array<out String>?,
    sortOrder: String?,
  ): Cursor? = answer(uri, projection)

  override fun query(
    uri: Uri,
    projection: Array<out String>?,
    queryArgs: Bundle?,
    cancellationSignal: CancellationSignal?,
  ): Cursor? = answer(uri, projection)

  private fun answer(uri: Uri, projection: Array<out String>?): Cursor? {
    return when (val path = SharePath.parse(uri.pathSegments)) {
      is SharePath.Items -> {
        val items = sessions.items(path.token) ?: return null
        val cursor = MatrixCursor(arrayOf(URI_COLUMN), items.size)
        items.indices.forEach { cursor.addRow(arrayOf<Any>(itemUri(path.token, it).toString())) }
        cursor.extras = Bundle().apply { putInt(POSITION_EXTRA, sessions.focused(path.token) ?: 0) }
        cursor
      }
      is SharePath.Item -> {
        val item = sessions.item(path.token, path.index) ?: return null
        val columns = projection?.filter { it in OPENABLE_COLUMNS }?.toTypedArray() ?: OPENABLE_COLUMNS
        val cursor = MatrixCursor(columns, 1)
        cursor.addRow(
          columns.map {
            when (it) {
              OpenableColumns.DISPLAY_NAME -> item.displayName
              OpenableColumns.SIZE -> item.sizeBytes
              else -> null
            }
          }.toTypedArray(),
        )
        cursor
      }
      null -> null
    }
  }

  override fun getType(uri: Uri): String? {
    val path = SharePath.parse(uri.pathSegments) as? SharePath.Item ?: return null
    return sessions.item(path.token, path.index)?.mimeType
  }

  override fun getStreamTypes(uri: Uri, mimeTypeFilter: String): Array<String>? {
    val path = SharePath.parse(uri.pathSegments) as? SharePath.Item ?: return null
    val item = sessions.item(path.token, path.index) ?: return null
    val types = listOfNotNull(item.mimeType, item.previewUri?.let { item.previewMimeType })
    return types.filter { ClipDescription.compareMimeTypes(it, mimeTypeFilter) }.toTypedArray().ifEmpty { null }
  }

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    if (mode != "r") throw SecurityException("A shared file opens read-only")
    val path = SharePath.parse(uri.pathSegments) as? SharePath.Item ?: throw FileNotFoundException(uri.toString())
    val item = sessions.item(path.token, path.index) ?: throw FileNotFoundException(uri.toString())
    return openSource(item.sourceUri)
  }

  /**
   * The item's file, or its preview still when the caller asks for an image
   * and the item is a video. The share sheet asks for any image type to draw the
   * strip's thumbnails.
   */
  override fun openTypedAssetFile(uri: Uri, mimeTypeFilter: String, opts: Bundle?): AssetFileDescriptor {
    val path = SharePath.parse(uri.pathSegments) as? SharePath.Item ?: throw FileNotFoundException(uri.toString())
    val item = sessions.item(path.token, path.index) ?: throw FileNotFoundException(uri.toString())
    val source =
      when {
        ClipDescription.compareMimeTypes(item.mimeType, mimeTypeFilter) -> item.sourceUri
        item.previewUri != null &&
          item.previewMimeType != null &&
          ClipDescription.compareMimeTypes(item.previewMimeType, mimeTypeFilter) -> item.previewUri
        else -> throw FileNotFoundException("No $mimeTypeFilter for $uri")
      }
    return AssetFileDescriptor(openSource(source), 0, AssetFileDescriptor.UNKNOWN_LENGTH)
  }

  /**
   * The share sheet reports a changed selection. The session is named by the
   * token the module put on the share intent, which every updated intent
   * carries; the ticked items are the intent's streams.
   */
  override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
    if (method != SELECTION_CHANGED || extras == null) return null
    val updated = parcelableIntent(extras) ?: return null
    val token = updated.getStringExtra(StarkeepShareModule.EXTRA_SESSION) ?: return null
    if (!ShareSessions.isToken(token)) return null
    val indexes =
      streamsOf(updated).mapNotNull { stream ->
        val path = SharePath.parse(stream.pathSegments) as? SharePath.Item
        path?.takeIf { it.token == token && stream.authority == authority() }?.index
      }
    sessions.select(token, indexes)
    // The custom actions read the selection when pressed, so they need no update.
    return Bundle()
  }

  override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException()

  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int =
    throw UnsupportedOperationException()

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
    throw UnsupportedOperationException()

  private fun authority(): String = authorityFor(context!!.packageName)

  private fun itemUri(token: String, index: Int): Uri = itemUri(context!!.packageName, token, index)

  private fun openSource(source: String): ParcelFileDescriptor {
    val parsed = Uri.parse(source)
    return when (parsed.scheme) {
      "file" -> ParcelFileDescriptor.open(File(parsed.path!!), ParcelFileDescriptor.MODE_READ_ONLY)
      "content" ->
        context!!.contentResolver.openFileDescriptor(parsed, "r") ?: throw FileNotFoundException(source)
      else -> throw FileNotFoundException(source)
    }
  }

  @Suppress("DEPRECATION")
  private fun parcelableIntent(extras: Bundle): Intent? =
    if (Build.VERSION.SDK_INT >= 33) {
      extras.getParcelable(Intent.EXTRA_INTENT, Intent::class.java)
    } else {
      extras.getParcelable(Intent.EXTRA_INTENT)
    }

  @Suppress("DEPRECATION")
  private fun streamsOf(intent: Intent): List<Uri> {
    if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
      return if (Build.VERSION.SDK_INT >= 33) {
        intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java) ?: emptyList()
      } else {
        intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM) ?: emptyList()
      }
    }
    val one =
      if (Build.VERSION.SDK_INT >= 33) {
        intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
      } else {
        intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)
      }
    return listOfNotNull(one)
  }

  companion object {
    /** `AdditionalContentContract.Columns.URI`, spelled out to compile below API 35. */
    const val URI_COLUMN = "uri"

    /** `AdditionalContentContract.CursorExtraKeys.POSITION`. */
    const val POSITION_EXTRA = "position"

    /** `AdditionalContentContract.MethodNames.ON_SELECTION_CHANGED`. */
    const val SELECTION_CHANGED = "onSelectionChanged"

    private val OPENABLE_COLUMNS = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)

    fun authorityFor(packageName: String) = "$packageName.starkeepshare"

    fun itemsUri(packageName: String, token: String): Uri = build(packageName, SharePath.itemsSegments(token))

    fun itemUri(packageName: String, token: String, index: Int): Uri =
      build(packageName, SharePath.itemSegments(token, index))

    private fun build(packageName: String, segments: List<String>): Uri {
      val builder = Uri.Builder().scheme("content").authority(authorityFor(packageName))
      segments.forEach { builder.appendPath(it) }
      return builder.build()
    }
  }
}
