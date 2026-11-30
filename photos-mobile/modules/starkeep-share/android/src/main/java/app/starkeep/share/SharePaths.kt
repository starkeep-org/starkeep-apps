package app.starkeep.share

/**
 * The provider's paths, read from a URI's path segments.
 *
 *   /<token>/items         the share sheet's strip: every item's URI
 *   /<token>/item/<index>  one item's file
 *
 * Plain Kotlin, so the JVM tests cover it. Anything else names nothing.
 */
sealed interface SharePath {
  val token: String

  data class Items(override val token: String) : SharePath

  data class Item(override val token: String, val index: Int) : SharePath

  companion object {
    fun parse(segments: List<String>): SharePath? {
      val token = segments.firstOrNull() ?: return null
      if (!ShareSessions.isToken(token)) return null
      return when {
        segments.size == 2 && segments[1] == "items" -> Items(token)
        segments.size == 3 && segments[1] == "item" -> {
          val index = segments[2].toIntOrNull() ?: return null
          if (index < 0 || segments[2] != index.toString()) null else Item(token, index)
        }
        else -> null
      }
    }

    fun itemsSegments(token: String): List<String> = listOf(token, "items")

    fun itemSegments(token: String, index: Int): List<String> = listOf(token, "item", index.toString())
  }
}
