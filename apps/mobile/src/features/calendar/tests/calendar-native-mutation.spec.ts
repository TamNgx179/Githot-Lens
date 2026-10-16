import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// Supplemental native call-shape regression, not a substitute for provider E2E.
const native = readFileSync(resolve(__dirname, '../../../../modules/lens-calendar/android/src/main/java/expo/modules/lenscalendar/DeviceCalendars.kt'), 'utf8');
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
