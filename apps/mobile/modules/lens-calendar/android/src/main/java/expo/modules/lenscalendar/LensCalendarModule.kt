package expo.modules.lenscalendar

import android.app.Activity
import android.accounts.Account
import android.database.ContentObserver
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.provider.CalendarContract
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.AuthorizationResult
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Calendar consent only. Never calls Credential Manager or changes Lens identity. */
class LensCalendarModule : Module() {
  private val reminderThread = HandlerThread("LensCalendarReminders").apply { start() }
  private val reminderHandler = Handler(reminderThread.looper)
  private val reminderRefresh = Runnable { appContext.reactContext?.let { context -> runCatching { LocalReminders(context).deliver() } } }
  private var observer: ContentObserver? = null
  private fun device() = DeviceCalendars(requireNotNull(appContext.reactContext))
  private fun stopObserver() { observer?.let { appContext.reactContext?.contentResolver?.unregisterContentObserver(it) }; observer = null }
  private var pending: Promise? = null
  private val requestCode = 41872
  private val scopes = listOf(
    "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    "https://www.googleapis.com/auth/calendar.events.owned"
  )
  override fun definition() = ModuleDefinition {
    Name("LensCalendar")
    // Disk failure must not crash unrelated screens. Erasure itself still fails and remains retryable.
    OnCreate { runCatching { CalendarOwnerState.pruneExpired(requireNotNull(appContext.reactContext)) }; reminderHandler.post(reminderRefresh) }
    // A Settings round-trip can grant notifications without changing any calendar data.
    // Revalidate the durable inventory on every resume, even outside the Calendar tab.
    OnActivityEntersForeground {
      reminderHandler.removeCallbacks(reminderRefresh)
      reminderHandler.post(reminderRefresh)
    }
    AsyncFunction("localReminderAccess") { LocalReminderScheduler(requireNotNull(appContext.reactContext)).exactAllowed() }
    AsyncFunction("requestLocalReminderAccess") { LocalReminderScheduler(requireNotNull(appContext.reactContext)).requestAccess() }
    AsyncFunction("reconcileLocalReminders") { LocalReminders(requireNotNull(appContext.reactContext)).deliver() }
    Events("onDeviceCalendarChanged")
    // Copies only text the user explicitly chose to copy (the Zalo link code).
    AsyncFunction("copyText") { text: String ->
      require(text.isNotEmpty() && text.length <= 200)
      val clipboard = requireNotNull(appContext.reactContext).getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
      clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Lens", text))
    }
    AsyncFunction("timezoneIds") { java.util.TimeZone.getAvailableIDs().filter { it == "UTC" || it.contains('/') } }
    AsyncFunction("deviceCalendars") { device().calendars() }
    AsyncFunction("clearCalendarOwner") { owner: String, requests: List<String> -> CalendarOwnerState.clear(requireNotNull(appContext.reactContext), owner, requests) }
    AsyncFunction("deviceEvents") { id: String, start: String, end: String, identity: String -> DeviceEventOptions(requireNotNull(appContext.reactContext)).events(id, start, end, identity) }
    AsyncFunction("deviceColors") { id: String, identity: String -> DeviceEventOptions(requireNotNull(appContext.reactContext)).colors(id, identity) }
    AsyncFunction("deviceInspect") { id: String, identity: String, event: String -> DeviceEventOptions(requireNotNull(appContext.reactContext)).inspect(id, identity, event) }
    AsyncFunction("deviceEventsInZone") { id: String, start: String, end: String, identity: String, zone: String -> DeviceEventOptions(requireNotNull(appContext.reactContext)).events(id, start, end, identity, zone) }
    AsyncFunction("deviceInspectInZone") { id: String, identity: String, event: String, zone: String -> DeviceEventOptions(requireNotNull(appContext.reactContext)).inspect(id, identity, event, zone) }
    AsyncFunction("deviceCreatePreflight") { input: Map<String, Any?> -> DeviceEventOptions(requireNotNull(appContext.reactContext)).preflightCreate(input) }
    AsyncFunction("deviceCreateStatus") { input: Map<String, Any?> -> DeviceEventOptions(requireNotNull(appContext.reactContext)).createStatus(input) }
    AsyncFunction("deviceWrite") { input: Map<String, Any?> -> if (listOf("allDay", "endDate", "recurrence", "colorKey", "scope", "reminderMinutes", "location").any { input.containsKey(it) }) DeviceEventOptions(requireNotNull(appContext.reactContext)).mutate(input, false) else device().write(input) }
    AsyncFunction("deviceDelete") { input: Map<String, Any?> -> DeviceEventOptions(requireNotNull(appContext.reactContext)).mutate(input, true) }
    OnStartObserving {
      stopObserver()
      val context = appContext.reactContext
      if (context?.checkSelfPermission(android.Manifest.permission.READ_CALENDAR) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
        observer = object : ContentObserver(Handler(Looper.getMainLooper())) {
          override fun onChange(selfChange: Boolean) {
            sendEvent("onDeviceCalendarChanged", emptyMap<String, Any>())
            // Debounce provider bursts and keep scanning off the main thread.
            reminderHandler.removeCallbacks(reminderRefresh); reminderHandler.postDelayed(reminderRefresh, 500)
          }
        }
        context.contentResolver.registerContentObserver(CalendarContract.CONTENT_URI, true, observer!!)
      }
    }
    OnStopObserving { stopObserver() }
    AsyncFunction("authorize") { serverClientId: String, promise: Promise -> authorize(serverClientId, null, promise) }
    AsyncFunction("authorizeAccount") { serverClientId: String, email: String, promise: Promise ->
      if (email.isBlank()) promise.reject("CALENDAR_AUTH_FAILED", "Calendar account is required.", null)
      else authorize(serverClientId, email, promise)
    }
    OnActivityResult { activity, result ->
      if (result.requestCode == requestCode && pending != null) {
        if (result.resultCode != Activity.RESULT_OK) { reject("CALENDAR_CANCELLED") }
        else try { complete(Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(result.data)) }
        catch (_: Exception) { reject("CALENDAR_AUTH_FAILED") }
      }
    }
    OnDestroy { stopObserver(); reminderHandler.removeCallbacks(reminderRefresh); reminderThread.quitSafely(); reject("CALENDAR_CANCELLED") }
  }
  private fun authorize(serverClientId: String, email: String?, promise: Promise) {
      val activity = appContext.currentActivity
      if (activity == null || serverClientId.isBlank()) {
        promise.reject("CALENDAR_NOT_CONFIGURED", "Calendar is not configured.", null)
      } else if (pending != null) {
        promise.reject("CALENDAR_BUSY", "Authorization already in progress.", null)
      } else {
        pending = promise
        activity.runOnUiThread {
          val request = AuthorizationRequest.builder().setRequestedScopes(scopes.map { Scope(it) })
            .requestOfflineAccess(serverClientId)
          // Server-side account replacement requires a new offline grant. Valid reuse
          // never reaches this method; do not revoke an existing authorization.
          if (email == null) request.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT or AuthorizationRequest.Prompt.CONSENT)
          else request.setAccount(Account(email, "com.google")).setPrompt(AuthorizationRequest.Prompt.CONSENT)
          Identity.getAuthorizationClient(activity).authorize(request.build())
            .addOnSuccessListener { result ->
              if (result.hasResolution()) {
                try {
                  activity.startIntentSenderForResult(result.pendingIntent!!.intentSender, requestCode, null, 0, 0, 0)
                } catch (_: Exception) { reject("CALENDAR_AUTH_FAILED") }
              } else { complete(result) }
            }.addOnFailureListener { reject("CALENDAR_AUTH_FAILED") }
        }
      }
    }
  private fun complete(result: AuthorizationResult) {
    val code = result.serverAuthCode
    if (!result.grantedScopes.containsAll(scopes) || code.isNullOrBlank()) {
      reject("CALENDAR_PERMISSION_REQUIRED"); return
    }
    pending?.resolve(mapOf("serverAuthCode" to code)); pending = null
  }
  private fun reject(code: String) {
    pending?.reject(code, "Calendar authorization did not complete.", null); pending = null
  }
}
