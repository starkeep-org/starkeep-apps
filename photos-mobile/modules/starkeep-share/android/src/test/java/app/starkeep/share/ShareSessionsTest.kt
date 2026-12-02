package app.starkeep.share

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private val SHEET = ShareSessions.Reader.SHARE_SHEET
private val RECIPIENT = ShareSessions.Reader.RECIPIENT

class ShareSessionsTest {
  private var now = 1_000L
  private var counter = 0

  private fun sessions(maxSessions: Int = 8) =
    ShareSessions(
      nowMs = { now },
      newToken = { (++counter).toString().padStart(32, '0') },
      ttlMs = 60_000,
      maxSessions = maxSessions,
    )

  private fun item(id: String) =
    ShareSessions.Item(id, "file:///s/$id.avif", "image/avif", "$id.avif", 10, null, null)

  @Test
  fun aShareStartsWithItsFocusedItemTicked() {
    val s = sessions()
    val token = s.open(listOf(item("a"), item("b"), item("c")), 1)
    assertEquals(listOf("b"), s.selectedRecordIds(token))
    assertEquals(1, s.focused(token))
  }

  @Test
  fun aSelectionChangeReplacesTheTickedItemsInShareOrder() {
    val s = sessions()
    val token = s.open(listOf(item("a"), item("b"), item("c")), 1)
    assertTrue(s.select(token, listOf(2, 0, 2, 9), SHEET))
    assertEquals(listOf("a", "c"), s.selectedRecordIds(token))
  }

  @Test
  fun anUnknownTokenNamesNothing() {
    val s = sessions()
    s.open(listOf(item("a")), 0)
    val other = "f".repeat(32)
    assertNull(s.items(other, SHEET))
    assertNull(s.item(other, 0, SHEET))
    assertFalse(s.select(other, listOf(0), SHEET))
    assertNull(s.selectedRecordIds(other))
  }

  @Test
  fun aShareExpires() {
    val s = sessions()
    val token = s.open(listOf(item("a")), 0)
    now += 60_001
    assertNull(s.items(token, SHEET))
  }

  @Test
  fun onlyTheNewestSharesStayOpen() {
    val s = sessions(maxSessions = 2)
    val first = s.open(listOf(item("a")), 0)
    val second = s.open(listOf(item("b")), 0)
    val third = s.open(listOf(item("c")), 0)
    assertNull(s.items(first, SHEET))
    assertEquals("b", s.item(second, 0, SHEET)?.recordId)
    assertEquals("c", s.item(third, 0, SHEET)?.recordId)
  }

  @Test
  fun anIndexOutsideTheShareNamesNothing() {
    val s = sessions()
    val token = s.open(listOf(item("a")), 0)
    assertNull(s.item(token, 1, SHEET))
    assertNull(s.item(token, -1, SHEET))
  }

  @Test
  fun theShareSheetReadsEveryItem() {
    val s = sessions()
    val token = s.open(listOf(item("a"), item("b"), item("c")), 1)
    assertEquals(3, s.items(token, SHEET)?.size)
    assertEquals("a", s.item(token, 0, SHEET)?.recordId)
    assertEquals("c", s.item(token, 2, SHEET)?.recordId)
  }

  @Test
  fun aRecipientReadsOnlyTheTickedItems() {
    val s = sessions()
    val token = s.open(listOf(item("a"), item("b"), item("c")), 1)
    assertNull(s.item(token, 0, RECIPIENT))
    assertEquals("b", s.item(token, 1, RECIPIENT)?.recordId)
    assertNull(s.item(token, 2, RECIPIENT))

    s.select(token, listOf(0, 2), SHEET)
    assertEquals("a", s.item(token, 0, RECIPIENT)?.recordId)
    assertNull(s.item(token, 1, RECIPIENT))
    assertEquals("c", s.item(token, 2, RECIPIENT)?.recordId)
  }

  @Test
  fun aRecipientCannotListTheShare() {
    val s = sessions()
    val token = s.open(listOf(item("a"), item("b")), 0)
    assertNull(s.items(token, RECIPIENT))
  }

  @Test
  fun aRecipientCannotChangeWhatIsTicked() {
    val s = sessions()
    val token = s.open(listOf(item("a"), item("b")), 0)
    assertFalse(s.select(token, listOf(0, 1), RECIPIENT))
    assertNull(s.item(token, 1, RECIPIENT))
    assertEquals(listOf("a"), s.selectedRecordIds(token))
  }

  @Test
  fun onlyASystemShareSheetReadsTheWholeShare() {
    val sheets = setOf("com.android.intentresolver")
    assertEquals(SHEET, ShareSessions.readerOf("com.android.intentresolver", sheets))
    assertEquals(RECIPIENT, ShareSessions.readerOf("com.example.messages", sheets))
    assertEquals(RECIPIENT, ShareSessions.readerOf(null, sheets))
  }

  @Test
  fun randomTokensHaveTheCheckedShape() {
    val token = ShareSessions.randomToken()
    assertTrue(ShareSessions.isToken(token))
    assertFalse(ShareSessions.isToken(token.uppercase().replace('0', 'G')))
    assertFalse(ShareSessions.isToken("abc"))
  }
}
