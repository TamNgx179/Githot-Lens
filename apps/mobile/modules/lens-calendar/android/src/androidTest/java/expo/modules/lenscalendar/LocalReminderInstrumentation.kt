package expo.modules.lenscalendar

import android.app.Activity
import android.app.Instrumentation
import android.app.NotificationManager
import android.content.ContentUris
import android.content.ContentValues
import android.os.Bundle
import android.provider.CalendarContract
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/** Real Calendar Provider + app-private inventory + NotificationManager, in an isolated test APK.
 * Alert delivery is invoked with controlled time; this is not the separate wall-clock UI acceptance.
 * Uses only a pre-existing, explicitly named disposable LOCAL QA calendar. Never inserts an account.
 */
class LocalReminderInstrumentation : Instrumentation() {
  private var mode = ""
  override fun onCreate(arguments: Bundle?) { super.onCreate(arguments); mode = arguments?.getString("mode").orEmpty(); start() }
  override fun onStart() {
    val result = Bundle(); val ids = mutableListOf<String>(); var checks = 0; var code = Activity.RESULT_CANCELED
    val context = targetContext; val resolver = context.contentResolver
    val manager = context.getSystemService(NotificationManager::class.java)
    val reminders = LocalReminders(context)
    if (mode == "read-denied") {
      try {
        check(context.checkSelfPermission(android.Manifest.permission.READ_CALENDAR) != android.content.pm.PackageManager.PERMISSION_GRANTED)
        reminders.deliver()
        check(manager.activeNotifications.isEmpty())
        result.putString("stream", "LOCAL_NATIVE_PERMISSION_PASS read-denied; no crash or notification\n")
        finish(Activity.RESULT_OK, result)
      } catch (error: Throwable) {
        result.putString("stream", "LOCAL_NATIVE_PERMISSION_FAIL read-denied ${error.javaClass.simpleName}\n")
        finish(Activity.RESULT_CANCELED, result)
      }
      return
    }
    try {
      val source = DeviceCalendars(context).calendars().single { it["localOnly"] == true && it["name"] == "Lens Week7 QA" }
      val calendar = source["id"] as String; val identity = source["identity"] as String
      val owner = "reminder-test-${UUID.randomUUID()}"
      val begin = if (mode == "all-day") (System.currentTimeMillis() / 86400000 + 1) * 86400000 else (System.currentTimeMillis() / 60000 + 15) * 60000
      val end = begin + if (mode == "all-day") 86400000 else 1800000; val alarm = begin - 300000
      fun format(time: Long, pattern: String) = SimpleDateFormat(pattern, Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("Asia/Bangkok") }.format(java.util.Date(time))
      val base = mutableMapOf<String, Any?>("owner" to owner, "clientRequestId" to UUID.randomUUID().toString(), "confirmed" to true,
        "calendarId" to calendar, "deviceIdentity" to identity, "title" to "QA native reminder isolation", "timezone" to "Asia/Bangkok",
        "date" to format(begin, "yyyy-MM-dd"), "endDate" to format(end, "yyyy-MM-dd"), "start" to format(begin, "HH:mm"), "end" to format(end, "HH:mm"), "allDay" to false, "reminderMinutes" to 5)
      val options = DeviceEventOptions(context)
      if (mode == "series") base["recurrence"] = mapOf("frequency" to "daily", "interval" to 1, "count" to 3)
      if (mode == "all-day") { base["allDay"] = true; base["endDate"] = format(begin, "yyyy-MM-dd") } // Input last day is inclusive.
      val saved = options.mutate(base, false)
      val event = saved["id"] as String; ids.add(event)
      // Controlled provider alert fixture; never rewrites another event or a real user's alarm.
      resolver.delete(CalendarContract.CalendarAlerts.CONTENT_URI, "event_id = ?", arrayOf(event))
      if (mode !in listOf("missing-alert", "series", "all-day", "multiple")) resolver.insert(CalendarContract.CalendarAlerts.CONTENT_URI, ContentValues().apply {
        put("event_id", event.toLong()); put("begin", begin); put("end", end); put("alarmTime", alarm); put("minutes", 5); put("state", 0)
      }) ?: error("Unable to insert fixture alert")
      fun active() = manager.activeNotifications.filter { it.tag == "lens-calendar:$event:$begin" }
      fun waitFor(wanted: Int) { repeat(40) { if (active().size == wanted) return; Thread.sleep(50) }; check(active().size == wanted) { "Expected $wanted LOCAL reminders, got ${active().size}" } }
      if (mode == "multiple") {
        for (offset in 1..2) {
          val shifted = base.toMutableMap().apply {
            put("clientRequestId", UUID.randomUUID().toString()); put("title", "QA independent reminder $offset")
            put("start", format(begin + offset * 60000L, "HH:mm")); put("end", format(end + offset * 60000L, "HH:mm"))
          }
          val next = options.mutate(shifted, false)["id"] as String; ids.add(next)
          resolver.delete(CalendarContract.CalendarAlerts.CONTENT_URI, "event_id = ?", arrayOf(next))
        }
        for (offset in 0..2) {
          reminders.deliver(alarm + offset * 60000L)
          val expected = offset + 1
          repeat(40) { if (manager.activeNotifications.count { note -> ids.any { id -> note.tag?.startsWith("lens-calendar:$id:") == true } } < expected) Thread.sleep(50) }
          check(manager.activeNotifications.count { note -> ids.any { id -> note.tag?.startsWith("lens-calendar:$id:") == true } } == expected) { "Lost or duplicated independent reminder $offset" }; checks++
        }
        reminders.clearOwner(owner)
        check(reminders.occurrences(alarm).none { it.target.event in ids }); checks++
      } else if (mode == "series") {
        val instances = reminders.occurrences(alarm).filter { it.target.tracked == event }
        check(instances.size == 3) { "Expected 3 independent recurring instances, got ${instances.size}" }; checks++
        reminders.deliver(alarm); waitFor(1); checks++
        check(reminders.occurrences(alarm + 1).count { it.target.tracked == event } == 2); checks++
        reminders.deliver(alarm + 86400000L)
        check(manager.activeNotifications.count { it.tag?.startsWith("lens-calendar:$event:") == true } == 2); checks++
        reminders.clearOwner(owner)
        check(reminders.occurrences(alarm).none { it.target.tracked == event }); checks++
      } else if (mode == "post-denied") {
        check(context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
        check(saved["state"] == "done" && saved["reminderUnconfirmed"] == true) { "Permission denial was reported as delivery-ready" }; checks++
        reminders.deliver(alarm); waitFor(0); checks++
      } else {
      reminders.deliver(alarm - 1); waitFor(0); checks++
      reminders.deliver(alarm); waitFor(1); check(active().single().notification.extras.getString("android.title") == base["title"]); checks++
      val postTime = active().single().postTime
      LocalReminders(context).deliver(alarm + 1); waitFor(1); check(active().single().postTime == postTime) { "Duplicate alert was reposted" }; checks++
      CalendarOwnerState.pruneExpired(context, System.currentTimeMillis() + 8 * 86400000L)
      check(LocalReminders(context).target(event, begin, end) != null) { "Write-journal TTL erased future reminder eligibility; expected=$begin/$end; live=${options.inspect(calendar, identity, event, "Asia/Bangkok")}" }; checks++
      val edit = base.toMutableMap().apply {
        put("clientRequestId", UUID.randomUUID().toString()); put("eventId", event)
        put("etag", options.inspect(calendar, identity, event, "Asia/Bangkok")["etag"]); put("reminderMinutes", null)
      }
      options.mutate(edit, false); waitFor(0)
      reminders.deliver(alarm + 2); waitFor(0); checks++
      val otherOwner = "reminder-other-${UUID.randomUUID()}"
      val otherInput = base.toMutableMap().apply { put("owner", otherOwner); put("clientRequestId", UUID.randomUUID().toString()); put("title", "QA owner independent reminder") }
      val other = options.mutate(otherInput, false)["id"] as String; ids.add(other)
      CalendarOwnerState.clear(context, owner, emptyList())
      check(reminders.target(event, begin, end) == null)
      check(reminders.target(other, begin, end) != null) { "Owner erasure removed another owner's reminder" }; checks++
      val deletion = mapOf("owner" to otherOwner, "clientRequestId" to UUID.randomUUID().toString(), "confirmed" to true,
        "calendarId" to calendar, "deviceIdentity" to identity, "eventId" to other, "etag" to options.inspect(calendar, identity, other, "Asia/Bangkok")["etag"])
      options.mutate(deletion, true)
      check(reminders.target(other, begin, end) == null); checks++
      }
      result.putString("stream", "LOCAL_NATIVE_INTEGRATION_PASS checks=$checks mode=$mode; real provider/notification store; controlled delivery time, not wall-clock proof\n")
      result.putInt("checks", checks)
      code = Activity.RESULT_OK
    } catch (failure: Throwable) {
      result.putString("stream", "LOCAL_NATIVE_INTEGRATION_FAIL checks=$checks ${failure.javaClass.simpleName}: ${failure.message}\n")
    } finally {
      ids.forEach { event ->
        runCatching { reminders.forget(event) }
        runCatching { resolver.delete(CalendarContract.CalendarAlerts.CONTENT_URI, "event_id = ?", arrayOf(event)) }
        runCatching { resolver.delete(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, event.toLong()), null, null) }
      }
    }
    // finish() terminates instrumentation; cleanup must complete before reporting success.
    finish(code, result)
  }
}
