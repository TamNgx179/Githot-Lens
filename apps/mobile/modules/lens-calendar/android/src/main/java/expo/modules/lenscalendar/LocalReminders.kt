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
  fun forget(event: String) { record(event)?.let { cancel(event, it) }; prefs.edit().remove(event).commit() }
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
      if (instance == null) forget(event) else manager.cancel(tag(event, instance), 1)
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
    !hasReminder || canNotify()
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
  fun deliver(now: Long = System.currentTimeMillis()) = synchronized(CalendarOwnerState.lock) {
    if (!readAllowed() || !canNotify()) return
    val cursor = resolver.query(CalendarContract.CalendarAlerts.CONTENT_URI, arrayOf("event_id", "begin", "end", "alarmTime", "minutes"),
      "alarmTime >= ? AND alarmTime <= ?", arrayOf((now - LocalReminderPolicy.grace).toString(), now.toString()), "alarmTime DESC") ?: return
    cursor.use {
      var checked = 0
      while (it.moveToNext() && checked++ < 256) {
        val event = it.getLong(0).toString(); val begin = it.getLong(1); val end = it.getLong(2); val minutes = it.getInt(4)
        if (!LocalReminderPolicy.due(now, it.getLong(3), begin, end, minutes)) continue
        val target = target(event, begin, end) ?: continue
        val record = record(target.tracked) ?: continue
        // Verify the live reminder too: stale provider alerts must not revive disabled/edited reminders.
        val reminder = resolver.query(CalendarContract.Reminders.CONTENT_URI, arrayOf("minutes"), "event_id = ? AND method = ? AND minutes = ?",
          arrayOf(event, CalendarContract.Reminders.METHOD_ALERT.toString(), minutes.toString()), null)?.use { c -> c.moveToFirst() } == true
        if (!reminder || begin in posted(record)) continue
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
    }
  }
}
