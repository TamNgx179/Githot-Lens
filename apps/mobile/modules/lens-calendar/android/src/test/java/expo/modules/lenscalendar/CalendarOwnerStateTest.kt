package expo.modules.lenscalendar

import org.junit.Assert.*
import org.junit.Test

class CalendarOwnerStateTest {
  private val revision = "00000000-0000-4000-8000-000000000001"
  @Test fun exactOwnerIncludesUnindexedLegacyChunksAndInventory() {
    for (prefix in listOf("", "key_v1-")) {
      for (suffix in listOf("", "-revisions", "-$revision-0", "-$revision-1999"))
        for (kind in listOf("create", "edit")) assertTrue(CalendarOwnerState.isOwnerBatchKey("a", prefix + "lens-$kind-batch-61" + suffix))
    }
  }
  @Test fun neighboursSharedCredentialsAndOtherKeychainsArePreserved() {
    for (key in listOf("lens-create-batch-61-62", "lens-create-batch-61-62-$revision-0",
      "lens-create-batch-62-$revision-0", "other-lens-create-batch-61-$revision-0",
      "lens-calendar-deleted-61", "lens-refresh-token", "key_v1-lens-refresh-token",
      "lens-create-batch-61-invalid-revision-0", "lens-create-batch-61-000000000000000000000000000000000000-0", "lens-create-batch-61-$revision-0-extra"))
      assertFalse(key, CalendarOwnerState.isOwnerBatchKey("a", key))
  }
  @Test fun unicodeOwnerUsesCodePointsLikeJavaScriptArrayFrom() {
    assertTrue(CalendarOwnerState.isOwnerBatchKey("a😀", "lens-create-batch-61-1f600-$revision-0"))
    assertFalse(CalendarOwnerState.isOwnerBatchKey("a😀", "lens-create-batch-61-d83d-de00-$revision-0"))
  }
}
