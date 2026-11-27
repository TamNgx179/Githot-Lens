package expo.modules.lenscalendar

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import java.util.concurrent.Executors

/** One immutable alarm for the earliest owned occurrence, with a durable inventory as source of truth. */
internal class LocalReminderScheduler(private val context: Context) {
  private val alarms get() = context.getSystemService(AlarmManager::class.java)
  private fun operation() = PendingIntent.getBroadcast(context, 0,
    Intent(context, LocalReminderAlarmReceiver::class.java).setAction(ACTION).setData(Uri.parse("lens-reminders://wake")),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  fun exactAllowed() = Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()
  fun cancel() { alarms.cancel(operation()) }
  fun schedule(at: Long?) {
    if (at == null) { cancel(); return }
    if (exactAllowed()) {
      try { alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, operation()); return }
      catch (_: SecurityException) { /* Access can be revoked between check and scheduling. */ }
    }
    // A best-effort fallback, never reported to JS as an exact-delivery guarantee.
    alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, operation())
  }
  fun requestAccess() {
    if (Build.VERSION.SDK_INT >= 31 && !exactAllowed()) context.startActivity(
      Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:${context.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }
  companion object { const val ACTION = "expo.modules.lenscalendar.LOCAL_REMINDER" }
}

/** Private explicit alarm target; live provider data is revalidated before any notification. */
class LocalReminderAlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == LocalReminderScheduler.ACTION) LocalReminderWork.enqueue(this, context)
  }
}

/** Exported only for system lifecycle signals; ignores payload and never enrolls new events. */
class LocalReminderLifecycleReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action in setOf(Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_MY_PACKAGE_REPLACED,
        Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED)) {
      LocalReminderWork.enqueue(this, context)
    }
  }
}

internal object LocalReminderWork {
  private val executor = Executors.newSingleThreadExecutor()
  fun enqueue(receiver: BroadcastReceiver, context: Context) {
    val pending = receiver.goAsync()
    executor.execute { try { runCatching { LocalReminders(context.applicationContext).deliver() } } finally { pending.finish() } }
  }
}
