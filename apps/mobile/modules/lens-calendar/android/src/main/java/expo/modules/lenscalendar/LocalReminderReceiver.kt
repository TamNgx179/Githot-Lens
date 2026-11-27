package expo.modules.lenscalendar

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import java.util.concurrent.Executors

/** Provider reminder broadcast is a wake-up signal, never authority or trusted event data.
 * Requery only owned, live, due LOCAL reminders even when another sender wakes the receiver.
 */
class LocalReminderReceiver : BroadcastReceiver() {
  companion object { private val executor = Executors.newSingleThreadExecutor() }
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != CalendarContract.ACTION_EVENT_REMINDER ||
      intent.data?.scheme != "content" || intent.data?.authority != CalendarContract.AUTHORITY) return
    val pending = goAsync()
    executor.execute { try { runCatching { LocalReminders(context.applicationContext).deliver() } } finally { pending.finish() } }
  }
}
