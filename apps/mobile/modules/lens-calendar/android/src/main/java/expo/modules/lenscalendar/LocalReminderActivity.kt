package expo.modules.lenscalendar

import android.app.Activity
import android.content.ContentUris
import android.content.Intent
import android.os.Bundle
import android.provider.CalendarContract
import android.widget.Toast

/** Internal immutable tap target: rechecks ownership/provider rows before forwarding to a calendar client. */
class LocalReminderActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val event = intent.getStringExtra("event").orEmpty()
    val begin = intent.getLongExtra("begin", -1); val end = intent.getLongExtra("end", -1)
    val target = runCatching { synchronized(CalendarOwnerState.lock) { LocalReminders(this).target(event, begin, end) } }.getOrNull()
    val vi = resources.configuration.locales[0].language == "vi"
    if (target != null) {
      val view = Intent(Intent.ACTION_VIEW, ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, event.toLong()))
        .putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, begin).putExtra(CalendarContract.EXTRA_EVENT_END_TIME, end)
      if (runCatching { startActivity(view); true }.getOrDefault(false)) { finish(); return }
    }
    Toast.makeText(this, if (vi) "Không mở được sự kiện. Hãy kiểm tra lịch trên máy." else "Event unavailable. Check the device calendar.", Toast.LENGTH_LONG).show()
    packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
    finish()
  }
}
