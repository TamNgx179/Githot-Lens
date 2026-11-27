package expo.modules.lenscalendar

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CalendarContract
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import org.json.JSONObject

/** Access existing calendars only. Never act as an account/sync adapter. */
class DeviceCalendars(private val context: Context) {
  private val resolver get() = context.contentResolver
  private fun requireRead() { check(context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED) { "DEVICE_CALENDAR_PERMISSION_REQUIRED" } }
  private fun requireWrite() { requireRead(); check(context.checkSelfPermission(Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED) { "DEVICE_CALENDAR_WRITE_REQUIRED" } }
  private fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
  private fun fingerprint(id: String, title: String, start: Long, end: Long, location: String, note: String) = hash(JSONArrayString(listOf(id, title, start, end, location, note)))
  private fun JSONArrayString(parts: List<Any>) = org.json.JSONArray(parts).toString()
  private fun format(value: Long, pattern: String, zone: String): String = SimpleDateFormat(pattern, Locale.ROOT).apply { timeZone = TimeZone.getTimeZone(zone) }.format(java.util.Date(value))
  private fun instant(date: String, time: String, zone: String): Long {
    require(Regex("(?:202[6-9]|20[3-9][0-9]|2100)-[0-9]{2}-[0-9]{2}").matches(date) && Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]").matches(time)) { "DEVICE_CALENDAR_INVALID" }
    require(TimeZone.getAvailableIDs().contains(zone)) { "DEVICE_CALENDAR_TIMEZONE_INVALID" }
    val text = "$date $time"
    val parser = SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.ROOT).apply { isLenient = false; timeZone = TimeZone.getTimeZone(zone) }
    val value = try { parser.parse(text)!!.time } catch (_: Exception) { throw IllegalArgumentException("DEVICE_CALENDAR_DST_INVALID") }
    require(format(value, "yyyy-MM-dd HH:mm", zone) == text) { "DEVICE_CALENDAR_DST_INVALID" }
    // Reject repeated local times, rather than silently picking an offset.
    require(listOf(-120, -90, -60, -30, 30, 60, 90, 120).none { format(value + it * 60000L, "yyyy-MM-dd HH:mm", zone) == text }) { "DEVICE_CALENDAR_DST_INVALID" }
    return value
  }
  fun calendars(): List<Map<String, Any>> {
    requireRead()
    val result = mutableListOf<Map<String, Any>>()
    resolver.query(CalendarContract.Calendars.CONTENT_URI, arrayOf("_id", "calendar_displayName", "calendar_timezone", "calendar_access_level", "account_type", "account_name", "visible", "sync_events"), null, null, "_id ASC")?.use { cursor ->
      while (cursor.moveToNext()) {
        check(result.size < 100) { "DEVICE_CALENDAR_TOO_MANY_CALENDARS" }
        result.add(mapOf("id" to cursor.getLong(0).toString(), "identity" to hash("${cursor.getLong(0)}:${cursor.getString(4)}:${cursor.getString(5)}"), "name" to (cursor.getString(1) ?: "Calendar"), "timezone" to (cursor.getString(2)?.takeIf { TimeZone.getAvailableIDs().contains(it) } ?: TimeZone.getDefault().id), "writable" to (cursor.getInt(3) >= CalendarContract.Calendars.CAL_ACCESS_CONTRIBUTOR), "localOnly" to (cursor.getString(4) == CalendarContract.ACCOUNT_TYPE_LOCAL)))
        // Account identity is separate from the user-renamable calendar display name.
        result[result.lastIndex] = result.last() + mapOf("accountName" to (cursor.getString(5) ?: ""), "accountType" to (cursor.getString(4) ?: ""), "visible" to (cursor.getInt(6) != 0), "syncEvents" to (cursor.getInt(7) != 0))
      }
    } ?: throw IllegalStateException("DEVICE_CALENDAR_UNAVAILABLE")
    return result
  }
  private fun calendar(id: String, write: Boolean = false): Map<String, Any> {
    require(Regex("[0-9]{1,18}").matches(id)) { "DEVICE_CALENDAR_INVALID" }
    val found = calendars().find { it["id"] == id } ?: throw IllegalStateException("DEVICE_CALENDAR_REMOVED")
    check(!write || found["writable"] == true) { "DEVICE_CALENDAR_READ_ONLY" }
    return found
  }
  fun events(id: String, startDate: String, endDate: String, identity: String): Map<String, Any> {
    val selected = calendar(id); val zone = selected["timezone"] as String
    check(selected["identity"] == identity) { "DEVICE_CALENDAR_SOURCE_CHANGED" }
    val begin = instant(startDate, "00:00", zone)
    val finish = if (endDate == "2101-01-01") instant("2100-12-31", "00:00", zone) + 86400000 else instant(endDate, "00:00", zone)
    require(finish > begin && finish - begin <= 32 * 86400000L) { "DEVICE_CALENDAR_RANGE_INVALID" }
    val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().apply { ContentUris.appendId(this, begin - 86400000); ContentUris.appendId(this, finish + 86400000) }.build()
    val items = mutableListOf<Map<String, Any>>()
    resolver.query(uri, arrayOf("event_id", "title", "begin", "end", "eventLocation", "description", "allDay", "rrule", "rdate", "original_id"), "calendar_id = ?", arrayOf(id), "begin ASC")?.use { cursor ->
      while (cursor.moveToNext()) {
        check(items.size < 2000) { "DEVICE_CALENDAR_RANGE_TOO_LARGE" }
        val eventId = cursor.getLong(0).toString(); val title = cursor.getString(1) ?: ""
        val start = cursor.getLong(2); val end = cursor.getLong(3); val location = cursor.getString(4) ?: ""; val note = cursor.getString(5) ?: ""
        val allDay = cursor.getInt(6) != 0; val displayZone = if (allDay) "UTC" else zone
        val date = format(start, "yyyy-MM-dd", displayZone); val endDay = format(end, "yyyy-MM-dd", displayZone)
        items.add(mapOf("id" to "$eventId:$start", "nativeId" to eventId, "date" to date, "endDate" to endDay, "title" to title.take(4000), "start" to format(start, "HH:mm", displayZone), "end" to format(end, "HH:mm", displayZone), "location" to location.take(4000), "note" to note.take(4000), "allDay" to allDay, "etag" to fingerprint(eventId, title, start, end, location, note), "editable" to (selected["writable"] == true && !allDay && date == endDay && cursor.isNull(7) && cursor.isNull(8) && cursor.isNull(9))))
      }
    } ?: throw IllegalStateException("DEVICE_CALENDAR_UNAVAILABLE")
    return mapOf("items" to items, "calendar" to selected)
  }
  fun delete(input: Map<String, Any?>): Map<String, Any> = synchronized(CalendarOwnerState.lock) { deleteLocked(input) }
  private fun deleteLocked(input: Map<String, Any?>): Map<String, Any> {
    requireWrite()
    val id = input["calendarId"] as? String ?: ""; val selected = calendar(id, true)
    check(input["deviceIdentity"] == selected["identity"]) { "DEVICE_CALENDAR_SOURCE_CHANGED" }
    val owner = input["owner"] as? String ?: ""; val request = input["clientRequestId"] as? String ?: ""
    CalendarOwnerState.requireActive(context, owner)
    require(owner.isNotBlank() && owner.length <= 128 && Regex("[a-fA-F0-9-]{36}").matches(request) && input["confirmed"] == true) { "DEVICE_CALENDAR_CONFIRMATION_REQUIRED" }
    val eventId = input["eventId"] as? String ?: ""; val expected = input["etag"] as? String ?: ""
    require(Regex("[0-9]{1,18}").matches(eventId) && expected.length == 64) { "DEVICE_CALENDAR_INVALID" }
    val prefs = context.getSharedPreferences("lens-calendar-journal", Context.MODE_PRIVATE)
    val key = hash("$owner:$request"); val digest = hash(JSONArrayString(listOf("delete", id, selected["identity"] as String, eventId, expected)))
    prefs.getString(key, null)?.let { old ->
      val record = JSONObject(old); check(record.getString("hash") == digest) { "DEVICE_CALENDAR_OPERATION_CONFLICT" }
      if (record.has("id")) return mapOf("state" to "done", "id" to eventId)
    }
    val uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId.toLong())
    var title = ""; var start = 0L; var end = 0L; var location = ""; var note = ""; var present = false
    resolver.query(uri, arrayOf("calendar_id", "title", "dtstart", "dtend", "eventLocation", "description", "allDay", "rrule", "rdate", "original_id"), null, null, null)?.use { row ->
      if (row.moveToFirst()) {
        present = true; check(row.getLong(0).toString() == id) { "DEVICE_CALENDAR_SOURCE_CHANGED" }
        check(row.getInt(6) == 0 && row.isNull(7) && row.isNull(8) && row.isNull(9)) { "DEVICE_CALENDAR_EDIT_UNSUPPORTED" }
        title = row.getString(1) ?: ""; start = row.getLong(2); end = row.getLong(3); location = row.getString(4) ?: ""; note = row.getString(5) ?: ""
        check(format(start, "yyyy-MM-dd", selected["timezone"] as String) == format(end, "yyyy-MM-dd", selected["timezone"] as String)) { "DEVICE_CALENDAR_EDIT_UNSUPPORTED" }
        check(expected == fingerprint(eventId, title, start, end, location, note)) { "DEVICE_CALENDAR_CONFLICT" }
      }
    } ?: throw IllegalStateException("DEVICE_CALENDAR_UNAVAILABLE")
    val cleanup = prefs.edit(); val cutoff = System.currentTimeMillis() - 7 * 86400000L
    prefs.all.forEach { (k, v) -> if (runCatching { JSONObject(v as String).getLong("at") < cutoff }.getOrDefault(true)) cleanup.remove(k) }
    check(cleanup.commit() && prefs.all.size < 128) { "DEVICE_CALENDAR_JOURNAL_FULL" }
    val record = JSONObject().put("hash", digest).put("ownerHash", CalendarOwnerState.ownerHash(owner)).put("at", System.currentTimeMillis())
    check(prefs.edit().putString(key, record.toString()).commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    if (present) {
      // Calendar Provider accepts conditional mutation only on the collection URI.
      val removed = resolver.delete(CalendarContract.Events.CONTENT_URI, "_id = ? AND calendar_id = ? AND COALESCE(title, '') = ? AND dtstart = ? AND dtend = ? AND COALESCE(eventLocation, '') = ? AND COALESCE(description, '') = ? AND allDay = 0 AND rrule IS NULL AND rdate IS NULL AND original_id IS NULL AND deleted = 0", arrayOf(eventId, id, title, start.toString(), end.toString(), location, note))
      check(removed == 1) { "DEVICE_CALENDAR_CONFLICT" }
    }
    record.put("id", eventId)
    check(prefs.edit().putString(key, record.toString()).commit()) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }
    LocalReminders(context).forget(eventId)
    return mapOf("state" to "done", "id" to eventId)
  }
  fun write(input: Map<String, Any?>): Map<String, Any> = synchronized(CalendarOwnerState.lock) { writeLocked(input) }
  private fun writeLocked(input: Map<String, Any?>): Map<String, Any> {
    requireWrite()
    val id = input["calendarId"] as? String ?: ""; val selected = calendar(id, true)
    check(input["deviceIdentity"] == selected["identity"]) { "DEVICE_CALENDAR_SOURCE_CHANGED" }
    val owner = input["owner"] as? String ?: ""; val request = input["clientRequestId"] as? String ?: ""
    CalendarOwnerState.requireActive(context, owner)
    require(owner.isNotBlank() && owner.length <= 128 && Regex("[a-fA-F0-9-]{36}").matches(request) && input["confirmed"] == true) { "DEVICE_CALENDAR_CONFIRMATION_REQUIRED" }
    val title = (input["title"] as? String ?: "").trim(); require(title.isNotEmpty() && title.length <= 120) { "DEVICE_CALENDAR_INVALID" }
    val zone = input["timezone"] as? String ?: error("DEVICE_CALENDAR_TIMEZONE_INVALID")
    val begin = CalendarTime.instant(input["date"] as? String ?: "", input["start"] as? String ?: "", zone)
    val finish = CalendarTime.instant(input["date"] as? String ?: "", input["end"] as? String ?: "", zone)
    require(finish > begin) { "DEVICE_CALENDAR_INVALID" }
    val eventId = input["eventId"] as? String; val expected = input["etag"] as? String
    require((eventId == null) == (expected == null)) { "DEVICE_CALENDAR_INVALID" }
    val prefs = context.getSharedPreferences("lens-calendar-journal", Context.MODE_PRIVATE)
    val key = hash("$owner:$request"); val digest = hash(JSONArrayString(listOf(id, selected["identity"] as String, title, begin, finish, zone, eventId ?: "", expected ?: "")))
    prefs.getString(key, null)?.let { old ->
      val record = JSONObject(old); check(record.getString("hash") == digest) { "DEVICE_CALENDAR_OPERATION_CONFLICT" }
      check(record.has("id")) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }
      return mapOf("state" to "done", "id" to record.getString("id"))
    }
    val uri = if (eventId != null) {
      require(Regex("[0-9]{1,18}").matches(eventId)) { "DEVICE_CALENDAR_INVALID" }
      ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, eventId.toLong())
    } else CalendarContract.Events.CONTENT_URI
    var oldTitle = ""; var oldStart = 0L; var oldEnd = 0L; var oldLocation = ""; var oldNote = ""
    if (eventId != null) resolver.query(uri, arrayOf("calendar_id", "title", "dtstart", "dtend", "eventLocation", "description", "allDay", "rrule", "rdate", "original_id"), null, null, null)?.use { row ->
      check(row.moveToFirst() && row.getLong(0).toString() == id) { "DEVICE_CALENDAR_REMOVED" }
      check(row.getInt(6) == 0 && row.isNull(7) && row.isNull(8) && row.isNull(9)) { "DEVICE_CALENDAR_EDIT_UNSUPPORTED" }
      oldTitle = row.getString(1) ?: ""; oldStart = row.getLong(2); oldEnd = row.getLong(3)
      oldLocation = row.getString(4) ?: ""; oldNote = row.getString(5) ?: ""
      check(format(oldStart, "yyyy-MM-dd", zone) == format(oldEnd, "yyyy-MM-dd", zone)) { "DEVICE_CALENDAR_EDIT_UNSUPPORTED" }
      check(expected == fingerprint(eventId, oldTitle, oldStart, oldEnd, oldLocation, oldNote)) { "DEVICE_CALENDAR_CONFLICT" }
    } ?: throw IllegalStateException("DEVICE_CALENDAR_UNAVAILABLE")
    // Bounded journal, no event bodies. An uncertain attempt is never blindly resent.
    val cleanup = prefs.edit(); val cutoff = System.currentTimeMillis() - 7 * 86400000L
    prefs.all.forEach { (k, v) -> if (runCatching { JSONObject(v as String).getLong("at") < cutoff }.getOrDefault(true)) cleanup.remove(k) }
    cleanup.commit(); check(prefs.all.size < 128) { "DEVICE_CALENDAR_JOURNAL_FULL" }
    val record = JSONObject().put("hash", digest).put("ownerHash", CalendarOwnerState.ownerHash(owner)).put("at", System.currentTimeMillis())
    check(prefs.edit().putString(key, record.toString()).commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    val values = ContentValues().apply { put("title", title); put("dtstart", begin); put("dtend", finish); put("eventTimezone", zone); if (eventId == null) put("calendar_id", id.toLong()) }
    val saved = if (eventId == null) resolver.insert(uri, values)?.lastPathSegment ?: throw IllegalStateException("DEVICE_CALENDAR_UNKNOWN_RESULT") else {
      // Compare original fields in the UPDATE predicate, not just a preflight read.
      val changed = resolver.update(CalendarContract.Events.CONTENT_URI, values, "_id = ? AND calendar_id = ? AND COALESCE(title, '') = ? AND dtstart = ? AND dtend = ? AND COALESCE(eventLocation, '') = ? AND COALESCE(description, '') = ? AND allDay = 0 AND rrule IS NULL AND rdate IS NULL AND original_id IS NULL AND deleted = 0", arrayOf(eventId, id, oldTitle, oldStart.toString(), oldEnd.toString(), oldLocation, oldNote))
      check(changed == 1) { "DEVICE_CALENDAR_CONFLICT" }; eventId
    }
    record.put("id", saved)
    check(prefs.edit().putString(key, record.toString()).commit()) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }
    val reminders = LocalReminders(context)
    val tracked = runCatching { reminders.changed(owner, saved, id, selected["identity"] as String, false, invalidate = true) }.getOrDefault(false)
    runCatching { reminders.deliver() }
    return if (tracked) mapOf("state" to "done", "id" to saved) else mapOf("state" to "done", "id" to saved, "reminderUnconfirmed" to true)
  }
}
