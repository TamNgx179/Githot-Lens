package expo.modules.lenscalendar

import org.junit.Assert.*
import org.junit.Test

class LocalRemindersTest {
  private val begin = 1795707480000L
  private val end = begin + 3600000L
  private val alarm = begin - 5 * 60000L
  @Test fun dueAtProviderInstantAndBriefDeliveryDelay() {
    assertTrue(LocalReminderPolicy.due(alarm, alarm, begin, end, 5))
    assertTrue(LocalReminderPolicy.due(alarm + 30000, alarm, begin, end, 5))
    assertFalse(LocalReminderPolicy.due(alarm - 1, alarm, begin, end, 5))
  }
  @Test fun staleChangedDisabledAndEndedOccurrencesCannotRevive() {
    assertFalse(LocalReminderPolicy.due(alarm + 300001, alarm, begin, end, 5))
    assertFalse(LocalReminderPolicy.due(alarm, alarm, begin + 60000, end, 5))
    assertFalse(LocalReminderPolicy.due(alarm, alarm, begin, end, 10))
    assertFalse(LocalReminderPolicy.due(end, end - 60000, end - 60000, end, 0))
    assertFalse(LocalReminderPolicy.due(alarm, alarm, begin, end, -1))
  }
  @Test fun localOwnedSourceRequiredAndGoogleAlwaysExcluded() {
    assertTrue(LocalReminderPolicy.eligible(true, true, true, false, false))
    assertFalse(LocalReminderPolicy.eligible(false, true, true, false, false))
    assertFalse(LocalReminderPolicy.eligible(true, false, true, false, false))
    assertFalse(LocalReminderPolicy.eligible(true, true, false, false, false))
    assertFalse(LocalReminderPolicy.eligible(true, true, true, true, false))
    assertFalse(LocalReminderPolicy.eligible(true, true, true, false, true))
  }
  @Test fun recurringAndAllDayInstantsAreIndependentOfDisplayTimezone() {
    val day = 86400000L
    for (offset in listOf(0L, day, 7 * day, 120 * day)) {
      assertTrue(LocalReminderPolicy.due(alarm + offset, alarm + offset, begin + offset, end + offset, 5))
    }
    val midnight = 1795737600000L
    assertTrue(LocalReminderPolicy.due(midnight - 10 * 60000, midnight - 10 * 60000, midnight, midnight + day, 10))
  }
  @Test fun occurrenceIdentitySeparatesEventsAndSeriesInstances() {
    assertEquals(LocalReminderPolicy.occurrence("69", begin), LocalReminderPolicy.occurrence("69", begin))
    assertNotEquals(LocalReminderPolicy.occurrence("69", begin), LocalReminderPolicy.occurrence("70", begin))
    assertNotEquals(LocalReminderPolicy.occurrence("69", begin), LocalReminderPolicy.occurrence("69", begin + 86400000))
  }
}
