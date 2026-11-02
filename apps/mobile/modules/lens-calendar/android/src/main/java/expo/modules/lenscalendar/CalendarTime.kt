package expo.modules.lenscalendar

import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.Date

/** Pure timezone policy, shared by both native write adapters. */
object CalendarTime {
  fun zone(value: String): TimeZone {
    check(value in TimeZone.getAvailableIDs()) { "DEVICE_CALENDAR_TIMEZONE_INVALID" }
    return TimeZone.getTimeZone(value)
  }
  private fun formatter(timezone: TimeZone) = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.ROOT).apply { isLenient = false; timeZone = timezone }
  private fun candidates(date: String, time: String, timezone: String): List<Long> {
    require(Regex("\\d{4}-\\d{2}-\\d{2}").matches(date) && Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]").matches(time)) { "DEVICE_CALENDAR_INVALID" }
    val text = "$date $time"
    val wall = try { formatter(TimeZone.getTimeZone("UTC")).parse(text)!!.time } catch (_: Exception) { error("DEVICE_CALENDAR_INVALID") }
    val tz = zone(timezone)
    val offsets = (-36..36 step 6).map { tz.getOffset(wall + it * 3600000L) }.toSet()
    return offsets.map { wall - it }.filter { formatter(tz).format(Date(it)) == text }.sorted()
  }
  fun instant(date: String, time: String, timezone: String): Long {
    val values = candidates(date, time, timezone)
    require(values.size == 1) { if (values.isEmpty()) "DEVICE_CALENDAR_DST_GAP" else "DEVICE_CALENDAR_DST_AMBIGUOUS" }
    return values[0]
  }
  fun dayStart(date: String, timezone: String): Long {
    for (minute in 0 until 1440) {
      val values = candidates(date, "%02d:%02d".format(Locale.ROOT, minute / 60, minute % 60), timezone)
      if (values.isNotEmpty()) return values[0]
    }
    error("DEVICE_CALENDAR_DATE_INVALID")
  }
}
