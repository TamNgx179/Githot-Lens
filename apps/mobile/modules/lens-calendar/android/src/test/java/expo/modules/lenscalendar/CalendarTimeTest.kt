package expo.modules.lenscalendar

import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class CalendarTimeTest {
  @Test fun sameInstantAcrossPhones() {
    val saved = CalendarTime.instant("2026-10-26", "07:00", "Asia/Ho_Chi_Minh")
    assertEquals("2026-10-26T00:00:00Z", Instant.ofEpochMilli(saved).toString())
    val other = Instant.ofEpochMilli(saved).atZone(CalendarTime.zone("America/New_York").toZoneId())
    assertEquals("2026-10-25", other.toLocalDate().toString()); assertEquals(20, other.hour)
  }
  @Test fun rejectsGapsAndOverlaps() {
    for ((date, time, zone) in listOf(Triple("2026-03-08", "02:30", "America/New_York"), Triple("2026-11-01", "01:30", "America/New_York"), Triple("2026-10-04", "02:15", "Australia/Lord_Howe"), Triple("2026-04-05", "01:45", "Australia/Lord_Howe"))) {
      assertThrows(IllegalArgumentException::class.java) { CalendarTime.instant(date, time, zone) }
    }
  }
  @Test fun dayBoundsAreNotAlwaysTwentyFourHours() {
    val spring = CalendarTime.dayStart("2026-03-09", "America/New_York") - CalendarTime.dayStart("2026-03-08", "America/New_York")
    val autumn = CalendarTime.dayStart("2026-11-02", "America/New_York") - CalendarTime.dayStart("2026-11-01", "America/New_York")
    assertEquals(23 * 3600000L, spring); assertEquals(25 * 3600000L, autumn)
  }
  @Test fun invalidZonesNeverBecomeGmt() { assertThrows(IllegalStateException::class.java) { CalendarTime.zone("Invalid/Zone") } }
}
