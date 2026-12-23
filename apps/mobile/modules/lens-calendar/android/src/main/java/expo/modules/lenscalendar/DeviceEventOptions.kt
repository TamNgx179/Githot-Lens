package expo.modules.lenscalendar

import android.Manifest
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.pm.PackageManager
import android.provider.CalendarContract
import java.security.MessageDigest
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale
import java.util.TimeZone
import org.json.JSONArray
import org.json.JSONObject

/** Account-owned native events. Never impersonates a sync adapter or writes raw colors. */
class DeviceEventOptions(private val context: Context) {
  companion object { private val mutationLock = CalendarOwnerState.lock }
  private val resolver get() = context.contentResolver
  private val fields = arrayOf("_id", "calendar_id", "title", "dtstart", "dtend", "duration", "eventLocation", "description", "allDay", "rrule", "rdate", "exdate", "exrule", "original_id", "originalInstanceTime", "originalAllDay", "eventTimezone", "eventColor_index", "eventColor", "hasAlarm", "deleted", "eventStatus")
  private fun hash(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
  private fun source(id: String, identity: String, write: Boolean = false): Map<String, Any> {
    check(context.checkSelfPermission(Manifest.permission.READ_CALENDAR) == PackageManager.PERMISSION_GRANTED) { "DEVICE_CALENDAR_PERMISSION_REQUIRED" }
    if (write) check(context.checkSelfPermission(Manifest.permission.WRITE_CALENDAR) == PackageManager.PERMISSION_GRANTED) { "DEVICE_CALENDAR_WRITE_REQUIRED" }
    val result = DeviceCalendars(context).calendars().find { it["id"] == id && it["identity"] == identity } ?: error("DEVICE_CALENDAR_SOURCE_CHANGED")
    check(!write || result["writable"] == true) { "DEVICE_CALENDAR_READ_ONLY" }; return result
  }
  private fun row(id: String, calendar: String): Map<String, String?>? {
    require(Regex("[0-9]{1,18}").matches(id)) { "DEVICE_CALENDAR_INVALID" }
    return resolver.query(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, id.toLong()), fields, null, null, null)?.use { cursor ->
      if (!cursor.moveToFirst() || cursor.getString(1) != calendar || cursor.getInt(cursor.getColumnIndexOrThrow(CalendarContract.Events.DELETED)) != 0) null
      else fields.indices.associate { fields[it] to if (cursor.isNull(it)) null else cursor.getString(it) }
    }
  }
  private fun fingerprint(row: Map<String, String?>, anchor: String? = null): String {
    val plain = row["allDay"] == "0" && row["rrule"].isNullOrEmpty() && row["rdate"].isNullOrEmpty() && row["original_id"] == null && row["eventColor_index"].isNullOrEmpty() && row["eventColor"] == null && anchor == null
    if (plain) return hash(JSONArray(listOf(row["_id"], row["title"] ?: "", row["dtstart"]!!.toLong(), row["dtend"]!!.toLong(), row["eventLocation"] ?: "", row["description"] ?: "")).toString())
    return hash(JSONArray(fields.map { row[it] ?: "" } + (anchor ?: "")).toString())
  }
  private fun format(value: Long, pattern: String, zone: String) = SimpleDateFormat(pattern, Locale.ROOT).apply { timeZone = TimeZone.getTimeZone(zone) }.format(java.util.Date(value))
  private fun date(value: String): Long {
    require(Regex("\\d{4}-\\d{2}-\\d{2}").matches(value)) { "DEVICE_CALENDAR_INVALID" }
    val parsed = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { isLenient = false; timeZone = TimeZone.getTimeZone("UTC") }.parse(value)!!.time
    require(format(parsed, "yyyy-MM-dd", "UTC") == value) { "DEVICE_CALENDAR_INVALID" }; return parsed
  }
  private fun nextDate(value: String): String = format(date(value) + 86400000L, "yyyy-MM-dd", "UTC")
  private fun weekday(value: String): Int = Calendar.getInstance(TimeZone.getTimeZone("UTC")).run { timeInMillis = date(value); (get(Calendar.DAY_OF_WEEK) + 5) % 7 + 1 }
  private fun duration(value: String?): Long {
    val text = value?.removePrefix("+") ?: ""
    Regex("P(\\d+)S").matchEntire(text)?.let { return it.groupValues[1].toLong() * 1000 }
    val parts = Regex("P(?:(\\d+)W)?(?:(\\d+)D)?(?:T(?:(\\d+)H)?(?:(\\d+)M)?(?:(\\d+)S)?)?").matchEntire(text) ?: error("DEVICE_CALENDAR_EDIT_UNSUPPORTED")
    val n = parts.groupValues.drop(1).map { it.toLongOrNull() ?: 0L }
    return (((n[0] * 7 + n[1]) * 24 + n[2]) * 3600 + n[3] * 60 + n[4]) * 1000
  }
  private fun instant(date: String, time: String, zone: String): Long {
    require(Regex("\\d{4}-\\d{2}-\\d{2}").matches(date) && date >= "2026-01-01" && date <= "2101-01-01" && Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]").matches(time)) { "DEVICE_CALENDAR_INVALID" }
    require(zone in TimeZone.getAvailableIDs()) { "DEVICE_CALENDAR_TIMEZONE_INVALID" }
    return CalendarTime.instant(date, time, zone)
  }
  fun colors(id: String, identity: String): List<Map<String, String>> {
    source(id, identity)
    var name = ""; var type = ""
    resolver.query(ContentUris.withAppendedId(CalendarContract.Calendars.CONTENT_URI, id.toLong()), arrayOf("account_name", "account_type"), null, null, null)?.use { if (it.moveToFirst()) { name = it.getString(0); type = it.getString(1) } }
    val result = mutableListOf<Map<String, String>>()
    resolver.query(CalendarContract.Colors.CONTENT_URI, arrayOf("color_index", "color"), "account_name = ? AND account_type = ? AND color_type = ?", arrayOf(name, type, CalendarContract.Colors.TYPE_EVENT.toString()), null)?.use { cursor ->
      while (cursor.moveToNext() && result.size < 64) {
        val color = String.format(Locale.ROOT, "#%06X", cursor.getInt(1) and 0xFFFFFF)
        result.add(mapOf("key" to cursor.getString(0), "color" to color, "name" to color))
      }
    }
    source(id, identity); return result
  }
  private val weekdays = listOf("MO", "TU", "WE", "TH", "FR", "SA", "SU")
  private fun recurrence(input: Any?, date: String, allDay: Boolean, zone: String): String? {
    if (input == null) return null
    val rule = input as? Map<*, *> ?: error("DEVICE_CALENDAR_REPEAT_INVALID")
    require(rule.keys.all { it in listOf("frequency", "interval", "weekdays", "monthDay", "ordinal", "weekday", "count", "until") }) { "DEVICE_CALENDAR_REPEAT_INVALID" }
    val frequency = rule["frequency"] as? String ?: ""; val rawInterval = rule["interval"] as? Number
    val interval = rawInterval?.toInt() ?: 0
    require(frequency in listOf("daily", "weekly", "monthly", "yearly") && interval in 1..99 && rawInterval!!.toDouble() == interval.toDouble() && !(rule.containsKey("count") && rule.containsKey("until"))) { "DEVICE_CALENDAR_REPEAT_INVALID" }
    var result = "FREQ=${frequency.uppercase(Locale.ROOT)};INTERVAL=$interval;WKST=MO"
    if (frequency == "weekly") {
      val days = (rule["weekdays"] as? List<*>)?.map { val n = it as? Number ?: error("DEVICE_CALENDAR_REPEAT_INVALID"); require(n.toDouble() == n.toInt().toDouble()); n.toInt() } ?: emptyList()
      require(days.isNotEmpty() && days.size <= 7 && days.distinct().size == days.size && days.all { it in 1..7 } && weekday(date) in days) { "DEVICE_CALENDAR_REPEAT_INVALID" }
      result += ";BYDAY=" + days.sorted().joinToString(",") { weekdays[it - 1] }
    } else require(!rule.containsKey("weekdays")) { "DEVICE_CALENDAR_REPEAT_INVALID" }
    if (listOf("monthDay", "ordinal", "weekday").any { rule.containsKey(it) }) {
      require(frequency == "monthly") { "DEVICE_CALENDAR_REPEAT_INVALID" }
      val current = java.util.Calendar.getInstance(TimeZone.getTimeZone("UTC")).apply { timeInMillis = date(date) }
      val day = current.get(java.util.Calendar.DAY_OF_MONTH); val last = current.getActualMaximum(java.util.Calendar.DAY_OF_MONTH)
      fun integer(key: String): Int { val n = rule[key] as? Number ?: error("DEVICE_CALENDAR_REPEAT_INVALID"); require(n.toDouble() == n.toInt().toDouble()); return n.toInt() }
      if (rule.containsKey("monthDay")) {
        val n = integer("monthDay")
        require(!rule.containsKey("ordinal") && !rule.containsKey("weekday") && (n == -1 || n in 1..31) && day == if (n == -1) last else n) { "DEVICE_CALENDAR_REPEAT_INVALID" }
        result += ";BYMONTHDAY=$n"
      } else {
        val n = integer("ordinal"); val d = integer("weekday")
        require(n in listOf(-1, 1, 2, 3, 4, 5) && d in 1..7 && d == weekday(date) && if (n == -1) day + 7 > last else (day + 6) / 7 == n) { "DEVICE_CALENDAR_REPEAT_INVALID" }
        result += ";BYDAY=$n${weekdays[d - 1]}"
      }
    }
    if (rule.containsKey("count")) { val n = rule["count"] as? Number ?: error("DEVICE_CALENDAR_REPEAT_INVALID"); require(n.toInt() in 1..999 && n.toDouble() == n.toInt().toDouble()) { "DEVICE_CALENDAR_REPEAT_INVALID" }; result += ";COUNT=${n.toInt()}" }
    if (rule.containsKey("until")) {
      val until = rule["until"] as? String ?: error("DEVICE_CALENDAR_REPEAT_INVALID"); require(until >= date && until <= "2100-12-31") { "DEVICE_CALENDAR_REPEAT_INVALID" }; date(until)
      result += ";UNTIL=" + if (allDay) until.replace("-", "") else format(instant(until, "23:59", zone) + 59000, "yyyyMMdd'T'HHmmss'Z'", "UTC")
    }
    return result
  }
  private fun parseRule(text: String?, date: String, zone: String): Map<String, Any>? {
    if (text.isNullOrEmpty()) return null
    val parts = text.split(';').map { it.split('=') }; require(parts.all { it.size == 2 } && parts.map { it[0] }.distinct().size == parts.size)
    val rule = parts.associate { it[0] to it[1] }; require(rule.keys.all { it in listOf("FREQ", "INTERVAL", "WKST", "BYDAY", "BYMONTHDAY", "COUNT", "UNTIL") } && (rule["WKST"] == null || rule["WKST"] == "MO"))
    val result = mutableMapOf<String, Any>("frequency" to (rule["FREQ"] ?: "").lowercase(Locale.ROOT), "interval" to (rule["INTERVAL"]?.toInt() ?: 1))
    rule["BYDAY"]?.let {
      if (rule["FREQ"] == "MONTHLY") {
        val match = Regex("^(-1|[1-5])(MO|TU|WE|TH|FR|SA|SU)$").matchEntire(it) ?: error("DEVICE_CALENDAR_REPEAT_INVALID")
        result["ordinal"] = match.groupValues[1].toInt(); result["weekday"] = weekdays.indexOf(match.groupValues[2]) + 1
      } else result["weekdays"] = it.split(',').map { day -> weekdays.indexOf(day) + 1 }
    }
    if (rule["FREQ"] == "WEEKLY" && !rule.containsKey("BYDAY")) result["weekdays"] = listOf(weekday(date))
    rule["BYMONTHDAY"]?.let { require(Regex("^(?:-1|[1-9]|[12]\\d|3[01])$").matches(it)); result["monthDay"] = it.toInt() }
    rule["COUNT"]?.let { result["count"] = it.toInt() }
    rule["UNTIL"]?.let { value ->
      val pattern = if (value.length == 8) "yyyyMMdd" else "yyyyMMdd'T'HHmmss'Z'"
      val parsed = SimpleDateFormat(pattern, Locale.ROOT).apply { isLenient = false; timeZone = TimeZone.getTimeZone("UTC") }.parse(value)!!
      result["until"] = format(parsed.time, "yyyy-MM-dd", if (value.length == 8) "UTC" else zone)
    }
    recurrence(result, date, true, zone); return result
  }
  private fun supported(row: Map<String, String?>, zone: String): Boolean = row["rdate"].isNullOrEmpty() && row["exdate"].isNullOrEmpty() && row["exrule"].isNullOrEmpty() && runCatching { parseRule(row["rrule"], format(row["dtstart"]!!.toLong(), "yyyy-MM-dd", if (row["allDay"] == "1") "UTC" else zone), zone); true }.getOrDefault(false)
  private fun eventPalette(id: String, identity: String): Map<String, String> = try {
    colors(id, identity).associate { it.getValue("key") to it.getValue("color") }
  } catch (_: Exception) {
    // Unsupported palette reads may fall back to the actual raw color; never hide revoked access.
    source(id, identity); emptyMap()
  }
  private fun readReminder(eventId: String): Map<String, Any?> {
    val reminder = runCatching {
      resolver.query(CalendarContract.Reminders.CONTENT_URI,
        arrayOf(CalendarContract.Reminders.MINUTES, CalendarContract.Reminders.METHOD),
        "${CalendarContract.Reminders.EVENT_ID} = ?", arrayOf(eventId), null)?.use { cursor ->
        when {
          !cursor.moveToFirst() -> mapOf("reminderMinutes" to null)
          cursor.getInt(1) == CalendarContract.Reminders.METHOD_ALERT -> {
            val minutes = cursor.getInt(0)
            if (minutes >= 0 && !cursor.moveToNext()) mapOf("reminderMinutes" to minutes) else emptyMap()
          }
          else -> emptyMap()
        }
      }.orEmpty()
    }.getOrDefault(emptyMap())
    return reminder
  }
  private fun item(row: Map<String, String?>, selected: Map<String, Any>, begin: Long, end: Long, palette: Map<String, String>, anchor: String? = null, viewZone: String? = null): Map<String, Any?> {
    val allDay = row["allDay"] == "1"; val sourceZone = if (allDay) "UTC" else row["eventTimezone"]?.takeIf { it in TimeZone.getAvailableIDs() } ?: selected["timezone"] as String
    val zone = if (allDay) "UTC" else viewZone ?: sourceZone
    val date = format(begin, "yyyy-MM-dd", zone); val repeat = !row["rrule"].isNullOrEmpty() || row["original_id"] != null
    val color = DeviceEventColors.resolve(row["eventColor_index"], row["eventColor"], palette)
    return mapOf("id" to if (anchor != null) "${row["_id"]}:$begin" else row["_id"], "nativeId" to row["_id"], "title" to (row["title"] ?: "").take(4000), "date" to date, "endDate" to format(end, "yyyy-MM-dd", zone), "start" to format(begin, "HH:mm", zone), "end" to format(end, "HH:mm", zone), "allDay" to allDay,
      "location" to (row["eventLocation"] ?: "").take(4000), "note" to (row["description"] ?: "").take(4000), "etag" to fingerprint(row, if (repeat) anchor else null), "editable" to (selected["writable"] == true && supported(row, sourceZone)),
      "recurringEventId" to if (repeat) row["original_id"] ?: row["_id"] else null, "originalStartTime" to if (repeat) anchor ?: row["originalInstanceTime"] else null, "series" to (repeat && anchor == null && row["original_id"] == null),
      "recurrence" to runCatching { parseRule(row["rrule"], format(row["dtstart"]!!.toLong(), "yyyy-MM-dd", sourceZone), sourceZone) }.getOrNull(),
      "eventTimezone" to sourceZone, "startInstant" to format(begin, "yyyy-MM-dd'T'HH:mm:ss'Z'", "UTC"), "endInstant" to format(end, "yyyy-MM-dd'T'HH:mm:ss'Z'", "UTC"),
      "colorKey" to row["eventColor_index"], "color" to color) +
      if (row["hasAlarm"] == "1") readReminder(row["_id"]!!) else mapOf("reminderMinutes" to null)
  }
  fun inspect(id: String, identity: String, event: String, viewZone: String? = null): Map<String, Any?> {
    viewZone?.let { CalendarTime.zone(it) }
    val selected = source(id, identity); val found = row(event, id) ?: error("DEVICE_CALENDAR_REMOVED")
    val begin = found["dtstart"]!!.toLong(); val end = found["dtend"]?.toLong() ?: begin + duration(found["duration"])
    val result = item(found, selected, begin, end, eventPalette(id, identity), viewZone = viewZone)
    source(id, identity); return result
  }
  fun events(id: String, startDate: String, endDate: String, identity: String, viewZone: String? = null): Map<String, Any> {
    val selected = source(id, identity); val zone = viewZone ?: selected["timezone"] as String
    val begin = CalendarTime.dayStart(startDate, zone); val end = CalendarTime.dayStart(endDate, zone)
    require(end > begin && end - begin <= 32 * 86400000L) { "DEVICE_CALENDAR_RANGE_INVALID" }
    val uri = CalendarContract.Instances.CONTENT_URI.buildUpon().apply { ContentUris.appendId(this, begin - 86400000); ContentUris.appendId(this, end + 86400000) }.build()
    val palette = eventPalette(id, identity)
    val result = mutableListOf<Map<String, Any?>>()
    val rows = mutableMapOf<String, Map<String, String?>>()
    resolver.query(uri, arrayOf("event_id", "begin", "end", "originalInstanceTime"), "calendar_id = ?", arrayOf(id), "begin ASC")?.use { cursor ->
      while (cursor.moveToNext()) {
        check(result.size < 2000) { "DEVICE_CALENDAR_RANGE_TOO_LARGE" }
        val event = cursor.getLong(0).toString(); val found = rows[event] ?: row(event, id)?.also { rows[event] = it } ?: continue
        val anchor = if (!found["rrule"].isNullOrEmpty() || found["original_id"] != null) (if (cursor.isNull(3)) cursor.getLong(1) else cursor.getLong(3)).toString() else null
        result.add(item(found, selected, cursor.getLong(1), cursor.getLong(2), palette, anchor, zone))
      }
    } ?: error("DEVICE_CALENDAR_UNAVAILABLE")
    source(id, identity); return mapOf("calendar" to selected, "items" to result)
  }
  private fun condition(row: Map<String, String?>): Pair<String, Array<String>> = Pair(fields.joinToString(" AND ") { "COALESCE(CAST($it AS TEXT), '') = ?" }, fields.map { row[it] ?: "" }.toTypedArray())
  private fun reminderResult(event: String, input: Map<String, Any?>): Map<String, Any> {
    val result = mutableMapOf<String, Any>("state" to "done", "id" to event)
    if (input["title"] != null && !runCatching {
      LocalReminders(context).changed(input["owner"] as String, event, input["calendarId"] as String, input["deviceIdentity"] as String, false)
    }.getOrDefault(false)) result["reminderUnconfirmed"] = true
    if (input.containsKey("reminderMinutes") && !runCatching {
      val id = input["calendarId"] as String
      check(row(event, id) != null)
      resolver.query(CalendarContract.Reminders.CONTENT_URI, arrayOf(CalendarContract.Reminders.MINUTES, CalendarContract.Reminders.METHOD),
        "${CalendarContract.Reminders.EVENT_ID} = ?", arrayOf(event), null)?.use { cursor ->
        val desired = (input["reminderMinutes"] as? Number)?.toInt()
        if (desired == null) !cursor.moveToFirst()
        else cursor.moveToFirst() && cursor.getInt(0) == desired && cursor.getInt(1) == CalendarContract.Reminders.METHOD_ALERT && !cursor.moveToNext()
      } == true
    }.getOrDefault(false)) result["reminderUnconfirmed"] = true
    return result
  }

  fun mutate(input: Map<String, Any?>, deleting: Boolean): Map<String, Any> = synchronized(mutationLock) { mutateLocked(input, deleting) }
  fun preflightCreate(input: Map<String, Any?>): Map<String, Any> = synchronized(mutationLock) {
    require(input["eventId"] == null && input["scope"] == null) { "DEVICE_CALENDAR_INVALID" }
    mutateLocked(input, false, true)
  }
  /** Read-only recovery: missing/expired/pending records do NOT authorize insertion. */
  fun createStatus(input: Map<String, Any?>): Map<String, Any> = synchronized(mutationLock) {
    val id = input["calendarId"] as? String ?: ""; val identity = input["deviceIdentity"] as? String ?: ""
    source(id, identity, true)
    val owner = input["owner"] as? String ?: ""; val request = input["clientRequestId"] as? String ?: ""
    CalendarOwnerState.requireActive(context, owner)
    require(owner.isNotBlank() && owner.length <= 128 && Regex("[a-fA-F0-9-]{36}").matches(request) && input["confirmed"] == true && input["eventId"] == null) { "DEVICE_CALENDAR_CONFIRMATION_REQUIRED" }
    val value = context.getSharedPreferences("lens-calendar-journal", Context.MODE_PRIVATE).getString(hash("$owner:$request"), null)
    if (value == null) mapOf("state" to "unknown") else {
      val record = JSONObject(value)
      check(record.getString("hash") == hash(JSONObject(input.toSortedMap()).toString())) { "DEVICE_CALENDAR_OPERATION_CONFLICT" }
      if (record.has("id")) reminderResult(record.getString("id"), input) else mapOf("state" to "unknown")
    }
  }
  private fun mutateLocked(input: Map<String, Any?>, deleting: Boolean, dryRun: Boolean = false): Map<String, Any> {
    val id = input["calendarId"] as? String ?: ""; val identity = input["deviceIdentity"] as? String ?: ""; val selected = source(id, identity, true)
    val owner = input["owner"] as? String ?: ""; val request = input["clientRequestId"] as? String ?: ""
    CalendarOwnerState.requireActive(context, owner)
    require(owner.isNotBlank() && owner.length <= 128 && Regex("[a-fA-F0-9-]{36}").matches(request) && input["confirmed"] == true) { "DEVICE_CALENDAR_CONFIRMATION_REQUIRED" }
    val event = input["eventId"] as? String; val expected = input["etag"] as? String
    require((event == null) == (expected == null) && (!deleting || event != null)) { "DEVICE_CALENDAR_INVALID" }
    val scope = input["scope"] as? String
    val prefs = context.getSharedPreferences("lens-calendar-journal", Context.MODE_PRIVATE); val key = hash("$owner:$request")
    val digest = if (deleting && scope == null) hash(JSONArray(listOf("delete", id, identity, event, expected)).toString()) else hash(JSONObject(input.toSortedMap()).toString())
    // A completed edit changes its own fingerprint. Recover the same confirmed
    // request before stale-event preflight, while still rechecking owner/source/permission.
    prefs.getString(key, null)?.let { val record = JSONObject(it); check(record.getString("hash") == digest) { "DEVICE_CALENDAR_OPERATION_CONFLICT" }; check(record.has("id")) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }; return reminderResult(record.getString("id"), input) }
    val existing = event?.let { row(it, id) }
    val zone = (input["timezone"] as? String ?: selected["timezone"] as String).also { CalendarTime.zone(it) }; val anchor = input["originalStartTime"] as? String
    require(input["allDay"] == null || input["allDay"] is Boolean) { "DEVICE_CALENDAR_INVALID" }
    require(scope == null || scope in listOf("instance", "series")) { "DEVICE_CALENDAR_SCOPE_INVALID" }
    val recurring = existing != null && (!existing["rrule"].isNullOrEmpty() || existing["original_id"] != null)
    if (existing != null) {
      check(supported(existing, zone)) { "DEVICE_CALENDAR_EDIT_UNSUPPORTED" }
      require(if (recurring) scope in listOf("instance", "series") else scope == null) { "DEVICE_CALENDAR_SCOPE_INVALID" }
      require(scope != "series" || existing["original_id"] == null) { "DEVICE_CALENDAR_SCOPE_INVALID" }
      if (scope == "instance") require(anchor?.toLongOrNull() != null) { "DEVICE_CALENDAR_SCOPE_INVALID" }
      check(expected == fingerprint(existing, if (scope == "instance") anchor else null)) { "DEVICE_CALENDAR_CONFLICT" }
    } else check(event == null || deleting) { "DEVICE_CALENDAR_REMOVED" }
    val values = ContentValues()
    var desiredEnd: Long? = null
    if (!deleting) {
      val title = (input["title"] as? String ?: "").trim(); require(title.isNotEmpty() && title.length <= 120 && input["timezone"] == zone) { "DEVICE_CALENDAR_INVALID" }
      val date = input["date"] as? String ?: ""; val last = input["endDate"] as? String ?: date
      require(date >= "2026-01-01" && last >= date && last <= "2100-12-31") { "DEVICE_CALENDAR_INVALID" }
      val allDay = input["allDay"] == true
      val begin = instant(date, if (allDay) "00:00" else input["start"] as? String ?: "", if (allDay) "UTC" else zone)
      val end = instant(if (allDay) nextDate(last) else last, if (allDay) "00:00" else input["end"] as? String ?: "", if (allDay) "UTC" else zone)
      require(end > begin) { "DEVICE_CALENDAR_INVALID" }
      desiredEnd = end
      require(scope != "instance" || !input.containsKey("recurrence")) { "DEVICE_CALENDAR_SCOPE_INVALID" }
      val rule = recurrence(input["recurrence"], date, allDay, zone)
      values.put("title", title); values.put("dtstart", begin); values.put("eventTimezone", if (allDay) "UTC" else zone); values.put("allDay", if (allDay) 1 else 0)
      if (rule != null) { values.put("rrule", rule); values.put("duration", if (allDay) "P${(end - begin) / 86400000}D" else "PT${(end - begin) / 1000}S"); values.putNull("dtend") }
      else { values.put("dtend", end); values.putNull("duration"); if (scope != "instance") values.putNull("rrule") }
      // An absent key leaves an existing location unchanged.
      if (input.containsKey("location")) {
        val location = (input["location"] as? String ?: error("DEVICE_CALENDAR_INVALID")).trim(); require(location.length <= 200) { "DEVICE_CALENDAR_INVALID" }
        if (location.isEmpty()) values.putNull("eventLocation") else values.put("eventLocation", location)
      }
      if (input.containsKey("colorKey")) {
        val color = input["colorKey"] as? String
        require(color == null || colors(id, identity).any { it["key"] == color }) { "DEVICE_CALENDAR_COLOR_INVALID" }
        // Clearing only the key does not reliably clear the provider's raw color.
        // Do not claim a reset or impersonate a sync adapter to write EVENT_COLOR.
        check(color != null || existing == null || existing["eventColor_index"].isNullOrEmpty() && existing["eventColor"].let { it == null || it == "0" }) { "DEVICE_CALENDAR_COLOR_RESET_UNSUPPORTED" }
        if (color == null) values.putNull("eventColor_index") else values.put("eventColor_index", color)
      }
      if (event == null) values.put("calendar_id", id.toLong())
    }
    val reminder = input["reminderMinutes"]
    if (!deleting && reminder != null) {
      require(reminder is Number && reminder.toDouble() == reminder.toInt().toDouble() && reminder.toInt() in 0..40320) { "DEVICE_CALENDAR_INVALID" }
      val calendars = CalendarContract.Calendars.CONTENT_URI
      val supported = resolver.query(ContentUris.withAppendedId(calendars, id.toLong()),
        arrayOf(CalendarContract.Calendars.MAX_REMINDERS, CalendarContract.Calendars.ALLOWED_REMINDERS), null, null, null)?.use { cursor ->
        cursor.moveToFirst() && cursor.getInt(0) > 0 &&
          cursor.getString(1)?.split(",")?.contains(CalendarContract.Reminders.METHOD_ALERT.toString()) == true
      } == true
      check(supported) { "DEVICE_CALENDAR_REMINDER_UNSUPPORTED" }
    }
    if (dryRun) { source(id, identity, true); return mapOf("state" to "valid") }
    val cleanup = prefs.edit(); val cutoff = System.currentTimeMillis() - 7 * 86400000L
    prefs.all.forEach { (k, v) -> if (runCatching { JSONObject(v as String).getLong("at") < cutoff }.getOrDefault(true)) cleanup.remove(k) }
    check(cleanup.commit() && prefs.all.size < 128) { "DEVICE_CALENDAR_JOURNAL_FULL" }
    source(id, identity, true)
    val record = JSONObject().put("hash", digest).put("ownerHash", CalendarOwnerState.ownerHash(owner)).put("at", System.currentTimeMillis())
    check(prefs.edit().putString(key, record.toString()).commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    val saved = if (existing == null && deleting) event!! else if (existing == null) resolver.insert(CalendarContract.Events.CONTENT_URI, values)?.lastPathSegment ?: error("DEVICE_CALENDAR_UNKNOWN_RESULT") else {
      val (where, args) = condition(existing)
      if (scope == "instance" && existing["original_id"] == null) {
        // Provider creates one exception, not a duplicated standalone series/event.
        val checkUri = CalendarContract.Instances.CONTENT_URI.buildUpon().apply { ContentUris.appendId(this, anchor!!.toLong() - 1); ContentUris.appendId(this, anchor.toLong() + 1) }.build()
        val exists = resolver.query(checkUri, arrayOf("event_id"), "event_id = ? AND begin = ?", arrayOf(event!!, anchor!!), null)?.use { it.moveToFirst() } == true
        check(exists && row(event!!, id) == existing) { "DEVICE_CALENDAR_CONFLICT" }
        if (!deleting) {
          // CONTENT_EXCEPTION_URI accepts DURATION, not DTEND. The provider
          // computes exception DTEND and clears DURATION itself atomically.
          val length = desiredEnd!! - values.getAsLong("dtstart")
          values.remove("dtend")
          values.put("duration", if (input["allDay"] == true) "P${length / 86400000}D" else "PT${length / 1000}S")
        }
        if (deleting) values.put("eventStatus", CalendarContract.Events.STATUS_CANCELED)
        // ORIGINAL_ALL_DAY is provider-owned on exception insertion.
        values.put("originalInstanceTime", anchor!!.toLong())
        val operations = arrayListOf(
          android.content.ContentProviderOperation.newAssertQuery(CalendarContract.Events.CONTENT_URI).withSelection(where, args).withExpectedCount(1).build(),
          android.content.ContentProviderOperation.newInsert(ContentUris.withAppendedId(CalendarContract.Events.CONTENT_EXCEPTION_URI, event!!.toLong())).withValues(values).build())
        resolver.applyBatch(CalendarContract.AUTHORITY, operations)[1].uri?.lastPathSegment ?: error("DEVICE_CALENDAR_UNKNOWN_RESULT")
      } else {
        val changed = if (deleting) resolver.delete(CalendarContract.Events.CONTENT_URI, where, args) else resolver.update(CalendarContract.Events.CONTENT_URI, values, where, args)
        check(changed == 1) { "DEVICE_CALENDAR_CONFLICT" }; event!!
      }
    }
    if (!deleting) {
      val confirmed = row(saved, id) ?: error("DEVICE_CALENDAR_UNKNOWN_RESULT")
      check(confirmed["title"] == values.getAsString("title") && confirmed["dtstart"]?.toLongOrNull() == values.getAsLong("dtstart") && confirmed["allDay"] == values.getAsString("allDay")) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }
      val confirmedEnd = confirmed["dtend"]?.toLongOrNull() ?: (confirmed["dtstart"]!!.toLong() + duration(confirmed["duration"]))
      check(confirmedEnd == desiredEnd) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }
      if (input.containsKey("location")) check(confirmed["eventLocation"].orEmpty() == values.getAsString("eventLocation").orEmpty()) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }
      if (input.containsKey("colorKey")) check(confirmed["eventColor_index"].orEmpty() == (input["colorKey"] as? String).orEmpty()) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }
    }
    record.put("id", saved); check(prefs.edit().putString(key, record.toString()).commit()) { "DEVICE_CALENDAR_UNKNOWN_RESULT" }
    if (!deleting && input.containsKey("reminderMinutes")) {
      runCatching {
        source(id, identity, true)
        val uri = CalendarContract.Reminders.CONTENT_URI
        val eventColumn = CalendarContract.Reminders.EVENT_ID
        val operations = arrayListOf(
          android.content.ContentProviderOperation.newDelete(uri).withSelection("$eventColumn = ?", arrayOf(saved)).build())
        if (reminder is Number) operations.add(android.content.ContentProviderOperation.newInsert(uri)
          .withValue(eventColumn, saved.toLong())
          .withValue(CalendarContract.Reminders.MINUTES, reminder.toInt())
          .withValue(CalendarContract.Reminders.METHOD, CalendarContract.Reminders.METHOD_ALERT).build())
        resolver.applyBatch(CalendarContract.AUTHORITY, operations)
      }
    }
    runCatching {
      val reminders = LocalReminders(context)
      // A deleted occurrence must not disable future occurrences of its series.
      reminders.changed(owner, if (deleting && scope == "instance") event!! else saved, id, identity, deleting,
        if (scope == "instance") anchor?.toLongOrNull() else null, invalidate = true)
      if (!deleting) reminders.deliver()
    }
    return if (deleting) mapOf("state" to "done", "id" to saved) else reminderResult(saved, input)
  }
}
