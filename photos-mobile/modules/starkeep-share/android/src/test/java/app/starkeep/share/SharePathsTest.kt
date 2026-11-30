package app.starkeep.share

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SharePathsTest {
  private val token = "0123456789abcdef0123456789abcdef"

  @Test
  fun readsTheStripPath() {
    assertEquals(SharePath.Items(token), SharePath.parse(listOf(token, "items")))
  }

  @Test
  fun readsAnItemPath() {
    assertEquals(SharePath.Item(token, 12), SharePath.parse(listOf(token, "item", "12")))
  }

  @Test
  fun roundTripsTheSegmentsItBuilds() {
    assertEquals(SharePath.Items(token), SharePath.parse(SharePath.itemsSegments(token)))
    assertEquals(SharePath.Item(token, 3), SharePath.parse(SharePath.itemSegments(token, 3)))
  }

  @Test
  fun refusesEverythingElse() {
    assertNull(SharePath.parse(emptyList()))
    assertNull(SharePath.parse(listOf("not-a-token", "items")))
    assertNull(SharePath.parse(listOf(token)))
    assertNull(SharePath.parse(listOf(token, "item")))
    assertNull(SharePath.parse(listOf(token, "item", "-1")))
    assertNull(SharePath.parse(listOf(token, "item", "01")))
    assertNull(SharePath.parse(listOf(token, "item", "x")))
    assertNull(SharePath.parse(listOf(token, "items", "extra")))
  }
}
