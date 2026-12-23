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
  /** Startup housekeeping only. No background-delivery guarantee while the app is closed. */
  fun pruneExpired(context: Context, now: Long = System.currentTimeMillis()) = synchronized(lock) {
    val prefs = context.getSharedPreferences("lens-calendar-journal", Context.MODE_PRIVATE)
    val editor = prefs.edit()
    prefs.all.forEach { (key, value) ->
      val record = runCatching { JSONObject(value as String) }.getOrNull()
      if (record == null || record.optLong("at", 0) <= now - retention) editor.remove(key)
    }
    check(editor.commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
  }
  /** Matches only this owner's exact pointer, inventory, or UUID chunk; not owner-prefix neighbours. */
  internal fun isOwnerBatchKey(owner: String, key: String): Boolean {
    val encoded = owner.codePoints().toArray().joinToString("-") { it.toString(16) }
    val plain = key.removePrefix("key_v1-")
    return listOf("lens-create-batch-$encoded", "lens-edit-batch-$encoded").any { base ->
      plain == base || plain == "$base-revisions" ||
        Regex("^" + Regex.escape(base) + "-[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}-[0-9]+$").matches(plain)
    }
  }
  private fun eraseLegacyBatches(context: Context, owner: String) {
    // Expo SecureStore57 stores encrypted values in these files. Inspect keys only, never decrypt.
    // Do not delete the shared AndroidKeyStore alias or credentials belonging to any account.
    for (name in listOf("SecureStore", context.packageName + "_preferences")) {
      val prefs = context.getSharedPreferences(name, Context.MODE_PRIVATE)
      val editor = prefs.edit()
      prefs.all.keys.filter { isOwnerBatchKey(owner, it) }.forEach { editor.remove(it) }
      check(editor.commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    }
  }
  fun clear(context: Context, owner: String, requests: List<String>): Map<String, Any> = synchronized(lock) {
    require(owner.isNotBlank() && owner.length <= 128 && requests.size <= 100 &&
      requests.all { Regex("[a-fA-F0-9-]{36}").matches(it) }) { "DEVICE_CALENDAR_INVALID" }
    // A synchronous, durable fence is committed before touching the journal.
    val deleted = context.getSharedPreferences("lens-calendar-deleted-owners", Context.MODE_PRIVATE)
    check(deleted.edit().putBoolean(ownerHash(owner), true).commit()) { "DEVICE_CALENDAR_STORAGE_FAILED" }
    LocalReminders(context).clearOwner(owner)
    // The JS caller holds the owner write lane. This also removes orphan chunks never indexed by old APKs.
    eraseLegacyBatches(context, owner)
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
