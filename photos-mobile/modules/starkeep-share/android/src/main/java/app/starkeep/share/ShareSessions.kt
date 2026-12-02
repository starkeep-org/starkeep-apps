package app.starkeep.share

import java.security.SecureRandom

/**
 * The shares open right now: which files each one offers, and which of them
 * the person has ticked.
 *
 * Plain Kotlin with no Android types, so the JVM tests cover it whole. The
 * provider and the module translate URIs and intents into these calls.
 *
 * ## Why a share is named by a random token
 *
 * The provider is exported, because the share sheet and the app that receives
 * the files read them without a grant (see `AndroidManifest.xml`). Every URI
 * the provider answers carries a session's token, 128 random bits, so only an
 * app that was handed a URI from a share can open one. A token expires after
 * [ttlMs], and only the newest [maxSessions] sessions stay open.
 *
 * ## Who reads what
 *
 * A token alone opens nothing beyond what the member chose. The receiving app
 * holds the token too, because the token is part of every URI it receives, and
 * it can change the index in a URI. So every read names its [Reader]. The
 * share sheet sees every item, because it draws the strip and reports the
 * ticks. Any other app reads only the ticked items, and can neither list the
 * share nor change what is ticked.
 *
 * Held in memory only. A receiving app reads the files when the person sends,
 * and a share outliving this process has nothing left to send anyway.
 */
class ShareSessions(
  private val nowMs: () -> Long = System::currentTimeMillis,
  private val newToken: () -> String = ::randomToken,
  private val ttlMs: Long = 24L * 60 * 60 * 1000,
  private val maxSessions: Int = 8,
) {
  /** One file a share offers. */
  data class Item(
    val recordId: String,
    /** A `file://` or `content://` URI this app can open. */
    val sourceUri: String,
    val mimeType: String,
    val displayName: String,
    val sizeBytes: Long?,
    /** A still the share sheet can show for this item, when the item is not one. */
    val previewUri: String?,
    val previewMimeType: String?,
  )

  private class Session(
    val items: List<Item>,
    val focused: Int,
    val createdAtMs: Long,
    var selected: List<Int>,
  )

  /** Who is reading a share. See [readerOf]. */
  enum class Reader {
    /** Android's own share sheet, which draws the strip and reports the ticks. */
    SHARE_SHEET,

    /** Any other app, such as the one the member sends to. */
    RECIPIENT,
  }

  private val sessions = LinkedHashMap<String, Session>()

  /** Open a share of [items] with [focused] ticked. Returns its token. */
  @Synchronized
  fun open(items: List<Item>, focused: Int): String {
    require(items.isNotEmpty()) { "A share needs at least one item" }
    require(focused in items.indices) { "The focused item is not among the items" }
    prune()
    val token = newToken()
    sessions[token] = Session(items, focused, nowMs(), listOf(focused))
    while (sessions.size > maxSessions) sessions.remove(sessions.keys.first())
    return token
  }

  /**
   * The share's items, or null for an unknown or expired token. Only the share
   * sheet may list them.
   */
  @Synchronized
  fun items(token: String, reader: Reader): List<Item>? =
    if (reader == Reader.SHARE_SHEET) live(token)?.items else null

  /** The item the share opened on, or null for an unknown or expired token. */
  @Synchronized
  fun focused(token: String): Int? = live(token)?.focused

  /**
   * One item, or null when the token or the index names nothing. A recipient
   * gets only a ticked item.
   */
  @Synchronized
  fun item(token: String, index: Int, reader: Reader): Item? {
    val session = live(token) ?: return null
    if (reader == Reader.RECIPIENT && index !in session.selected) return null
    return session.items.getOrNull(index)
  }

  /**
   * Record what the share sheet now has ticked, as item indexes. Indexes that
   * name no item are dropped. Returns false for an unknown or expired token,
   * and for any reader but the share sheet.
   */
  @Synchronized
  fun select(token: String, indexes: List<Int>, reader: Reader): Boolean {
    if (reader != Reader.SHARE_SHEET) return false
    val session = live(token) ?: return false
    session.selected = indexes.filter { it in session.items.indices }.distinct()
    return true
  }

  /**
   * The record ids ticked now, in the share's order, or null for an unknown
   * or expired token. A share whose sheet never reported a change has its
   * focused item ticked.
   */
  @Synchronized
  fun selectedRecordIds(token: String): List<String>? {
    val session = live(token) ?: return null
    return session.selected.sorted().map { session.items[it].recordId }
  }

  private fun live(token: String): Session? {
    val session = sessions[token] ?: return null
    if (nowMs() - session.createdAtMs > ttlMs) {
      sessions.remove(token)
      return null
    }
    return session
  }

  private fun prune() {
    val now = nowMs()
    sessions.entries.removeAll { now - it.value.createdAtMs > ttlMs }
  }

  companion object {
    /** The sessions the provider and the module share. */
    val shared = ShareSessions()

    private val random = SecureRandom()

    fun randomToken(): String {
      val bytes = ByteArray(16)
      random.nextBytes(bytes)
      return bytes.joinToString("") { "%02x".format(it) }
    }

    /**
     * The reader behind [callingPackage]. [shareSheets] holds the system apps
     * that answer `Intent.ACTION_CHOOSER`. An unknown caller is a recipient.
     */
    fun readerOf(callingPackage: String?, shareSheets: Set<String>): Reader =
      if (callingPackage != null && callingPackage in shareSheets) Reader.SHARE_SHEET else Reader.RECIPIENT

    /** Whether [token] has the shape [randomToken] makes. Checked before any lookup. */
    fun isToken(token: String): Boolean = token.length == 32 && token.all { it in '0'..'9' || it in 'a'..'f' }
  }
}
