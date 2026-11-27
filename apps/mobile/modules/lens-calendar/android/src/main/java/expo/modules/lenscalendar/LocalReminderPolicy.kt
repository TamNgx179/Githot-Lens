package expo.modules.lenscalendar

/** Provider times are instants, including all-day and recurring occurrences. */
internal object LocalReminderPolicy {
  const val grace = 5 * 60000L
  fun due(now: Long, alarm: Long, begin: Long, end: Long, minutes: Int): Boolean =
    minutes in 0..40320 && end > begin && end > now && alarm <= now &&
      now - alarm <= grace && begin - minutes * 60000L == alarm
  fun eligible(local: Boolean, sameSource: Boolean, owned: Boolean, deleted: Boolean, cancelled: Boolean): Boolean =
    local && sameSource && owned && !deleted && !cancelled
  fun occurrence(event: String, begin: Long) = "$event:$begin"
}
