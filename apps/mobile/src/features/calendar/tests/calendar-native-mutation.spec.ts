import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// Supplemental native call-shape regression, not a substitute for provider E2E.
it('uses explicit Google chooser or pinned renewal without signing Lens out and hosts shared feedback above the native modal', () => {
  const bridge = readFileSync(resolve(__dirname, '../../../../modules/lens-calendar/android/src/main/java/expo/modules/lenscalendar/LensCalendarModule.kt'), 'utf8');
  expect(bridge).toContain('AuthorizationRequest.Prompt.SELECT_ACCOUNT or AuthorizationRequest.Prompt.CONSENT');
  expect(bridge).toContain('request.setAccount(Account(email, "com.google"))');
  expect(bridge).not.toMatch(/clearToken\(|revokeAccess\(|signOut\(|GET_ACCOUNTS/);
  const dialog = readFileSync(resolve(__dirname, '../components/CalendarDialog.tsx'), 'utf8');
  expect(dialog).toContain("from '../../../shared/feedback/FeedbackProvider'");
  expect(dialog.indexOf('<FeedbackNotice />')).toBeGreaterThan(dialog.indexOf('</KeyboardAvoidingView>'));
});
it('preflights structured options before journal/provider mutation and uses read-only status for recovery', () => {
  const options = readFileSync(resolve(__dirname, '../../../../modules/lens-calendar/android/src/main/java/expo/modules/lenscalendar/DeviceEventOptions.kt'), 'utf8');
  const status = options.slice(options.indexOf('fun createStatus('), options.indexOf('private fun mutateLocked('));
  expect(status).toContain('source(id, identity, true)'); expect(status).toContain('hash(JSONObject(input.toSortedMap()).toString())');
  expect(status).toContain('mapOf("state" to "unknown")'); expect(status).not.toMatch(/resolver\.(insert|update|delete)|putString|\.commit\(/);
  expect(options.indexOf('if (dryRun)')).toBeLessThan(options.indexOf('val cleanup = prefs.edit()'));
  expect(options).toContain('mutateLocked(input, false, true)');
  expect(options).toContain('input["timezone"] == zone'); expect(options).toContain('val begin = instant('); expect(options).toContain('val rule = recurrence(');
});
const native = readFileSync(resolve(__dirname, '../../../../modules/lens-calendar/android/src/main/java/expo/modules/lenscalendar/DeviceCalendars.kt'), 'utf8');
it('exports native visible/sync metadata without changing Android source flags', () => {
  const catalog = native.slice(native.indexOf('fun calendars()'), native.indexOf('private fun calendar('));
  expect(catalog).toContain('"visible" to (cursor.getInt(6) != 0)'); expect(catalog).toContain('"syncEvents" to (cursor.getInt(7) != 0)');
  expect(catalog).not.toMatch(/resolver\.(insert|update|delete)/);
});
it('exports account metadata independently from calendar display names without filtering to a single Gmail', () => {
  expect(native).toContain('"accountName" to (cursor.getString(5) ?: "")');
  expect(native).toContain('"accountType" to (cursor.getString(4) ?: "")');
  expect(native).toContain('null, null, "_id ASC"');
  expect(native).toContain('hash("${cursor.getLong(0)}:${cursor.getString(4)}:${cursor.getString(5)}")');
});
it('avoids the provider Selection not permitted failure for conditional event edits and deletes', () => {
  expect(native).not.toMatch(/resolver\.(?:update|delete)\(uri,/);
  expect(native).toContain('resolver.update(CalendarContract.Events.CONTENT_URI, values, "_id = ? AND calendar_id = ?');
  expect(native).toContain('resolver.delete(CalendarContract.Events.CONTENT_URI, "_id = ? AND calendar_id = ?');
});
it('keeps mutations narrowly fenced by ID, source, full snapshot and ordinary-event type', () => {
  const calls = native.split('\n').filter(line => /resolver\.(?:update|delete)\(/.test(line));
  expect(calls).toHaveLength(2);
  for (const call of calls) for (const field of ['_id = ?', 'calendar_id = ?', "COALESCE(title, '') = ?", 'dtstart = ?', 'dtend = ?',
    "COALESCE(eventLocation, '') = ?", "COALESCE(description, '') = ?", 'allDay = 0', 'rrule IS NULL', 'rdate IS NULL', 'original_id IS NULL', 'deleted = 0', 'arrayOf(eventId, id,']) expect(call).toContain(field);
  expect(native).toContain('check(changed == 1)'); expect(native).toContain('check(removed == 1)');
  expect(native).not.toContain('CALLER_IS_SYNCADAPTER'); expect(native).not.toContain('.clear()');
});
