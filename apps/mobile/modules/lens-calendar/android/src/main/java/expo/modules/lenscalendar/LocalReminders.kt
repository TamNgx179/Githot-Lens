package expo.modules.lenscalendar

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.CalendarContract
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

/** Inventory is independent of the seven-day write journal. No event bodies are persisted. */
internal class LocalReminders(private val context: Context) {
  companion object { const val CHANNEL = "lens-calendar-reminders"; private const val MAX_EVENTS = 2000 }
  private val resolver get() = context.contentResolver
  private val prefs get() = context.getSharedPreferences("lens-local-reminders", Context.MODE_PRIVATE)
  private val manager get() = context.getSystemService(NotificationManager::class.java)
  private fun record(event: String): JSONObject? {
    val value = prefs.getString(event, null) ?: return null
    return runCatching { JSONObject(value) }.getOrNull()
  }
  private fun tag(event: String, begin: Long) = "lens-calendar:${LocalReminderPolicy.occurrence(event, begin)}"
  private fun posted(record: JSONObject): List<Long> = record.optJSONArray("posted")?.let { list -> (0 until list.length()).map { list.getLong(it) } } ?: emptyList()
  private fun cancel(event: String, record: JSONObject) { posted(record).forEach { manager.cancel(tag(event, it), 1) } }
  fun forget(event: String) { record(event)?.let { cancel(event, it) }; prefs.edit().remove(event).commit(); reconcile() }
  fun clearOwner(owner: String) = synchronized(CalendarOwnerState.lock) {
    val hash = CalendarOwnerState.ownerHash(owner)
    prefs.all.keys.toList().forEach { event -> record(event)?.takeIf { it.optString("owner") == hash }?.let { forget(event) } }
  }
  private fun readAllowed() = context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED
  fun canNotify(): Boolean {
    val vi = context.resources.configuration.locales[0].language == "vi"
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(CHANNEL, if (vi) "Nhắc lịch trên máy" else "Device calendar reminders", NotificationManager.IMPORTANCE_DEFAULT).apply { lockscreenVisibility = Notification.VISIBILITY_PRIVATE })
    return (Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) &&
      manager.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 26 || manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)
  }
  /** Called only after an explicitly confirmed write; never enrolls arbitrary provider events. */
  fun changed(owner: String, event: String, calendar: String, identity: String, deleting: Boolean, instance: Long? = null, invalidate: Boolean = false): Boolean = synchronized(CalendarOwnerState.lock) {
    if (deleting) {
      if (instance == null) forget(event) else { manager.cancel(tag(event, instance), 1); reconcile() }
      return true
    }
    val source = DeviceCalendars(context).calendars().find { it["id"] == calendar && it["identity"] == identity }
    if (source?.get("localOnly") != true) { forget(event); return true }
    val previous = record(event)
    if (previous != null && invalidate) cancel(event, previous)
    check(previous != null || prefs.all.size < MAX_EVENTS) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    val next = JSONObject().put("owner", CalendarOwnerState.ownerHash(owner)).put("calendar", calendar).put("identity", identity)
      .put("posted", previous?.optJSONArray("posted") ?: JSONArray())
    check(prefs.edit().putString(event, next.toString()).commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    // A denied permission does not undo a successfully saved event/reminder.
    val hasReminder = resolver.query(CalendarContract.Reminders.CONTENT_URI, arrayOf("_id"), "event_id = ? AND method = ?",
      arrayOf(event, CalendarContract.Reminders.METHOD_ALERT.toString()), null)?.use { it.moveToFirst() } == true
    reconcile()
    !hasReminder || canNotify() && LocalReminderScheduler(context).exactAllowed()
  }
  data class Target(val event: String, val tracked: String, val begin: Long, val end: Long, val title: String)
  fun target(event: String, begin: Long, end: Long): Target? {
    if (!readAllowed() || !Regex("[0-9]{1,18}").matches(event)) return null
    val row = resolver.query(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, event.toLong()),
      arrayOf("calendar_id", "title", "deleted", "eventStatus", "original_id"), null, null, null)?.use { cursor ->
      if (!cursor.moveToFirst()) null else listOf(cursor.getString(0), cursor.getString(1) ?: "", cursor.getString(2), cursor.getString(3), if (cursor.isNull(4)) null else cursor.getString(4))
    } ?: return null
    val tracked = if (record(event) != null) event else row[4] ?: return null
    val record = record(tracked) ?: return null
    if (context.getSharedPreferences("lens-calendar-deleted-owners", Context.MODE_PRIVATE).contains(record.optString("owner"))) return null
    val source = DeviceCalendars(context).calendars().find { it["id"] == row[0] } ?: return null
    if (!LocalReminderPolicy.eligible(source["localOnly"] == true, record.optString("calendar") == row[0] && record.optString("identity") == source["identity"],
        record.optString("owner").matches(Regex("[a-f0-9]{64}")), row[2] == "1", row[3] == CalendarContract.Events.STATUS_CANCELED.toString())) return null
    val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().apply { ContentUris.appendId(this, begin); ContentUris.appendId(this, begin + 1) }.build()
    val matches = resolver.query(uri, arrayOf("event_id", "begin", "end"), "event_id = ? AND begin = ?", arrayOf(event, begin.toString()), null)?.use { cursor ->
      cursor.moveToFirst() && cursor.getLong(1) == begin && cursor.getLong(2) == end
    } == true
    return if (matches) Target(event, tracked, begin, end, row[1]!!.take(120)) else null
  }
  internal data class Occurrence(val target: Target, val alarm: Long, val minutes: Int)
  /** Only enrolled IDs (including series exceptions), never CalendarAlerts or broadcast payloads. */
  internal fun occurrences(now: Long): List<Occurrence> {
    if (!readAllowed()) return emptyList()
    val ids = prefs.all.keys.filter { it.matches(Regex("[0-9]{1,18}")) }
    val result = mutableListOf<Occurrence>()
    val minutesByEvent = mutableMapOf<String, List<Int>>()
    val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().apply {
      ContentUris.appendId(this, now - LocalReminderPolicy.grace)
      ContentUris.appendId(this, now + 32 * 86400000L)
    }.build()
    for (batch in ids.chunked(128)) {
      val placeholders = batch.joinToString(",") { "?" }
      resolver.query(uri, arrayOf("event_id", "begin", "end"),
        "(event_id IN ($placeholders) OR original_id IN ($placeholders))", (batch + batch).toTypedArray(), "begin ASC")?.use { rows ->
        while (rows.moveToNext()) {
          check(result.size < 4096) { "DEVICE_CALENDAR_RANGE_TOO_LARGE" }
          val event = rows.getLong(0).toString(); val begin = rows.getLong(1); val end = rows.getLong(2)
          if (end <= now) continue
          val recordTarget = target(event, begin, end) ?: continue
          if (begin in posted(record(recordTarget.tracked) ?: continue)) continue
          val minutes = minutesByEvent.getOrPut(event) {
            resolver.query(CalendarContract.Reminders.CONTENT_URI, arrayOf("minutes"), "event_id = ? AND method = ?",
              arrayOf(event, CalendarContract.Reminders.METHOD_ALERT.toString()), null)?.use { reminders ->
              val values = mutableListOf<Int>(); while (reminders.moveToNext()) if (reminders.getInt(0) in 0..40320) values.add(reminders.getInt(0)); values
            } ?: emptyList()
          }
          // Lens currently creates one reminder. With externally added reminders, use the next due one.
          val minute = minutes.filter { begin - it * 60000L >= now - LocalReminderPolicy.grace }.maxOrNull() ?: continue
          result.add(Occurrence(recordTarget, begin - minute * 60000L, minute))
        }
      }
    }
    return result.distinctBy { LocalReminderPolicy.occurrence(it.target.event, it.target.begin) }
  }
  fun reconcile(now: Long = System.currentTimeMillis()) = synchronized(CalendarOwnerState.lock) {
    val scheduler = LocalReminderScheduler(context)
    if (!readAllowed() || !canNotify()) { scheduler.cancel(); return }
    val pending = occurrences(now)
    // Daily reconciliation covers long-future and unbounded recurring series without periodic polling.
    val next = pending.filter { it.alarm > now }.minOfOrNull { it.alarm }
    scheduler.schedule(if (prefs.all.isEmpty()) null else minOf(next ?: Long.MAX_VALUE, now + 86400000L))
  }
  fun deliver(now: Long = System.currentTimeMillis()) = synchronized(CalendarOwnerState.lock) {
    if (!readAllowed() || !canNotify()) { LocalReminderScheduler(context).cancel(); return }
    try {
      for (occurrence in occurrences(now)) {
        val target = occurrence.target; val event = target.event; val begin = target.begin; val end = target.end
        if (!LocalReminderPolicy.due(now, occurrence.alarm, begin, end, occurrence.minutes)) continue
        val record = record(target.tracked) ?: continue
        val intent = Intent(context, LocalReminderActivity::class.java).setData(android.net.Uri.parse("lens-local-reminder://event/$event/$begin"))
          .putExtra("event", event).putExtra("begin", begin).putExtra("end", end)
        val tap = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val vi = context.resources.configuration.locales[0].language == "vi"
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(context, CHANNEL) else Notification.Builder(context)
        val notification = builder.setSmallIcon(android.R.drawable.ic_menu_my_calendar)
          .setContentTitle(target.title).setContentText(DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(begin)) + " – " + DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(end)))
          .setSubText(if (vi) "Nhắc lịch trên máy" else "Device calendar reminder").setVisibility(Notification.VISIBILITY_PRIVATE)
          .setContentIntent(tap).setAutoCancel(true).setOnlyAlertOnce(true).setCategory(Notification.CATEGORY_EVENT).build()
        manager.notify(tag(target.tracked, begin), 1, notification)
        val seen = (posted(record) + begin).distinct().takeLast(64)
        check(prefs.edit().putString(target.tracked, record.put("posted", JSONArray(seen)).toString()).commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
      }
    } finally { reconcile(now) }
  }
}
