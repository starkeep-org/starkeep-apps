package app.starkeep.share

import android.content.ClipDescription
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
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
 *
 * ## Who may read what
 *
 * The app that receives a share holds the token, because the token is part of
 * each URI it receives. So the token alone is not enough: the provider asks
 * who is calling. Android's own share sheet reads every item, lists the strip
 * and reports the ticks. Any other app reads only the ticked items. Without
 * this, an app sent one photo could read every photo in the strip by changing
 * the index in its URI.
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
    return when (val path = parse(uri)) {
      is SharePath.Items -> {
        val items = sessions.items(path.token, reader()) ?: return null
        val cursor = MatrixCursor(arrayOf(URI_COLUMN), items.size)
        items.indices.forEach { cursor.addRow(arrayOf<Any>(itemUri(path.token, it).toString())) }
        cursor.extras = Bundle().apply { putInt(POSITION_EXTRA, sessions.focused(path.token) ?: 0) }
        cursor
      }
      is SharePath.Item -> {
        val item = sessions.item(path.token, path.index, reader()) ?: return null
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

  /**
   * An item's type, for any caller. Android does not always name the caller of
   * `getType`, and the share sheet needs every item's type to draw the strip.
   * A type reveals no picture.
   */
  override fun getType(uri: Uri): String? {
    val path = parse(uri) as? SharePath.Item ?: return null
    return sessions.item(path.token, path.index, ShareSessions.Reader.SHARE_SHEET)?.mimeType
  }

  override fun getStreamTypes(uri: Uri, mimeTypeFilter: String): Array<String>? {
    val path = parse(uri) as? SharePath.Item ?: return null
    val item = sessions.item(path.token, path.index, reader()) ?: return null
    val still = item.previewUri?.let { item.previewMimeType } ?: if (hasMediaThumbnail(item)) THUMBNAIL_TYPE else null
    val types = listOfNotNull(item.mimeType, still)
    return types.filter { ClipDescription.compareMimeTypes(it, mimeTypeFilter) }.toTypedArray().ifEmpty { null }
  }

  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
    if (mode != "r") throw SecurityException("A shared file opens read-only")
    val path = parse(uri) as? SharePath.Item ?: throw FileNotFoundException(uri.toString())
    val item = sessions.item(path.token, path.index, reader()) ?: throw FileNotFoundException(uri.toString())
    return openSource(item.sourceUri)
  }

  /**
   * The item's file, or a still for it when the caller asks for an image and
   * the item is a video. The share sheet asks for any image type to draw the
   * strip's thumbnails. A video with no poster yet borrows the media store's
   * thumbnail of its original, which the media store draws at the size in
   * `opts`.
   */
  override fun openTypedAssetFile(uri: Uri, mimeTypeFilter: String, opts: Bundle?): AssetFileDescriptor {
    val path = parse(uri) as? SharePath.Item ?: throw FileNotFoundException(uri.toString())
    val item = sessions.item(path.token, path.index, reader()) ?: throw FileNotFoundException(uri.toString())
    if (ClipDescription.compareMimeTypes(item.mimeType, mimeTypeFilter)) {
      return AssetFileDescriptor(openSource(item.sourceUri), 0, AssetFileDescriptor.UNKNOWN_LENGTH)
    }
    if (item.previewUri != null &&
      item.previewMimeType != null &&
      ClipDescription.compareMimeTypes(item.previewMimeType, mimeTypeFilter)
    ) {
      return AssetFileDescriptor(openSource(item.previewUri), 0, AssetFileDescriptor.UNKNOWN_LENGTH)
    }
    if (hasMediaThumbnail(item) && ClipDescription.compareMimeTypes(THUMBNAIL_TYPE, mimeTypeFilter)) {
      // A thumbnail carries no location, so it needs no `requireOriginal`.
      val thumbnailOf = Uri.parse(item.sourceUri).buildUpon().clearQuery().build()
      return context!!.contentResolver.openTypedAssetFileDescriptor(thumbnailOf, mimeTypeFilter, opts)
        ?: throw FileNotFoundException("No $mimeTypeFilter for $uri")
    }
    throw FileNotFoundException("No $mimeTypeFilter for $uri")
  }

  /**
   * The share sheet reports a changed selection. The share sheet passes its
   * own chooser intent under `EXTRA_INTENT`, and the updated share intent
   * nested inside that one under `EXTRA_INTENT` again
   * (`SelectionChangeCallback` in AOSP's IntentResolver). The session is
   * named by the token the module put on the share intent, which every
   * updated share intent carries; the ticked items are its streams.
   */
  override fun call(method: String, arg: String?, extras: Bundle?): Bundle? {
    if (method != SELECTION_CHANGED || extras == null) return null
    val chooser = parcelableIntent(extras) ?: return null
    val updated = chooser.extras?.let { parcelableIntent(it) } ?: chooser
    val token = updated.getStringExtra(StarkeepShareModule.EXTRA_SESSION) ?: return null
    if (!ShareSessions.isToken(token)) return null
    val indexes =
      streamsOf(updated).mapNotNull { stream ->
        val path = SharePath.parse(stream.pathSegments) as? SharePath.Item
        path?.takeIf { it.token == token && stream.authority == authority() }?.index
      }
    if (!sessions.select(token, indexes, reader())) return null
    // The custom actions read the selection when pressed, so they need no update.
    return Bundle()
  }

  override fun insert(uri: Uri, values: ContentValues?): Uri? = throw UnsupportedOperationException()

  override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?): Int =
    throw UnsupportedOperationException()

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
    throw UnsupportedOperationException()

  private fun authority(): String = authorityFor(context!!.packageName)

  /** A path under the authority that serves it: the strip's list, or one item's file. */
  private fun parse(uri: Uri): SharePath? =
    when (val path = SharePath.parse(uri.pathSegments)) {
      is SharePath.Items -> path.takeIf { uri.authority == stripAuthorityFor(context!!.packageName) }
      is SharePath.Item -> path.takeIf { uri.authority == authority() }
      null -> null
    }

  /** Who is calling: Android's share sheet, or any other app. */
  private fun reader(): ShareSessions.Reader {
    val caller =
      try {
        callingPackage
      } catch (_: SecurityException) {
        null
      }
    return ShareSessions.readerOf(caller, shareSheets)
  }

  /**
   * The system apps that answer `ACTION_CHOOSER`: `com.android.intentresolver`
   * on Android 14 and later, `android` before. The manifest's `<queries>` makes
   * them visible to this app.
   */
  private val shareSheets: Set<String> by lazy {
    val chooser = Intent(Intent.ACTION_CHOOSER)
    val pm = context!!.packageManager
    val found =
      if (Build.VERSION.SDK_INT >= 33) {
        pm.queryIntentActivities(chooser, PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_SYSTEM_ONLY.toLong()))
      } else {
        @Suppress("DEPRECATION")
        pm.queryIntentActivities(chooser, PackageManager.MATCH_SYSTEM_ONLY)
      }
    found.mapNotNull { it.activityInfo?.packageName }.toSet()
  }

  /** A video in the media store, which draws a thumbnail of any video it holds. */
  private fun hasMediaThumbnail(item: ShareSessions.Item): Boolean =
    item.previewUri == null && item.mimeType.startsWith("video/") && Uri.parse(item.sourceUri).scheme == "content"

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

    /** What the media store's thumbnails are. */
    private const val THUMBNAIL_TYPE = "image/jpeg"

    private val OPENABLE_COLUMNS = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)

    /** The authority of every item URI: the files a share sends. */
    fun authorityFor(packageName: String) = "$packageName.starkeepshare"

    /**
     * The authority of the strip's cursor. The share sheet shows no strip when
     * this authority matches any shared item's, so the same provider answers
     * under a second name (`PreviewDataProvider` in AOSP's IntentResolver).
     */
    fun stripAuthorityFor(packageName: String) = "$packageName.starkeepshare.strip"

    fun itemsUri(packageName: String, token: String): Uri =
      build(stripAuthorityFor(packageName), SharePath.itemsSegments(token))

    fun itemUri(packageName: String, token: String, index: Int): Uri =
      build(authorityFor(packageName), SharePath.itemSegments(token, index))

    private fun build(authority: String, segments: List<String>): Uri {
      val builder = Uri.Builder().scheme("content").authority(authority)
      segments.forEach { builder.appendPath(it) }
      return builder.build()
    }
  }
}
