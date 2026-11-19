package expo.modules.lenscalendar

import android.content.Context
import org.json.JSONObject
import java.security.MessageDigest

/** Serializes native writes with account erasure; never reads or mutates provider events. */
internal object CalendarOwnerState {
  val lock = Any()
  private const val retention = 7 * 86400000L
  fun ownerHash(owner: String) = MessageDigest.getInstance("SHA-256").digest(owner.toByteArray()).joinToString("") { "%02x".format(it) }
  fun requireActive(context: Context, owner: String) {
    check(!context.getSharedPreferences("lens-calendar-deleted-owners", Context.MODE_PRIVATE).contains(ownerHash(owner))) { "DEVICE_CALENDAR_OWNER_DELETED" }
  }
  fun clear(context: Context, owner: String, requests: List<String>): Map<String, Any> = synchronized(lock) {
    require(owner.isNotBlank() && owner.length <= 128 && requests.size <= 100 &&
      requests.all { Regex("[a-fA-F0-9-]{36}").matches(it) }) { "DEVICE_CALENDAR_INVALID" }
    // A synchronous, durable fence is committed before touching the journal.
    val deleted = context.getSharedPreferences("lens-calendar-deleted-owners", Context.MODE_PRIVATE)
    check(deleted.edit().putBoolean(ownerHash(owner), true).commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    val prefs = context.getSharedPreferences("lens-calendar-journal", Context.MODE_PRIVATE)
    val legacyKeys = requests.map { ownerHash("$owner:$it") }.toSet()
    val editor = prefs.edit(); val cutoff = System.currentTimeMillis() - retention
    var legacy = 0
    prefs.all.forEach { (key, value) ->
      val record = runCatching { JSONObject(value as String) }.getOrNull()
      if (record == null || record.optLong("at", 0) <= cutoff ||
        record.optString("ownerHash") == ownerHash(owner) || key in legacyKeys) editor.remove(key)
      else if (!record.has("ownerHash")) legacy++
    }
    check(editor.commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    // Old versions did not persist a reverse owner index; do not erase another owner's recovery record.
    mapOf("cleared" to true, "legacyUnattributed" to legacy)
  }
}
