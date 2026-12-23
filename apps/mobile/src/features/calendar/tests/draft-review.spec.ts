import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseCalendarDraftRequest } from '../contracts';
import { changedLocation, knownWarnings, proposedLocation, reviewRepeat, withRepeatEnd } from '../model/draft-review';
import { validateDraft } from '../model/calendar-model';
import { formDraftChanged, formDraftState } from '../model/form-draft-state';
import { newCreateBatch } from '../model/device-create-batch';
import { validCalendarDocumentOutput } from '../../../app/calendar-document';

const id = 'ec178889-53c2-4d51-b2e1-38a5a5556789', date = '2026-10-26'; // Monday
const draft = { title: 'Họp', date, endDate: date, start: '09:00', end: '10:00', allDay: false };

it('accepts a trimmed location only in contract v2', () => {
  expect(parseCalendarDraftRequest({ version: 2, requestId: id, draft: { ...draft, location: ' Phòng A3 ' } }).draft.location).toBe('Phòng A3');
  expect(parseCalendarDraftRequest({ version: 2, requestId: id, draft: { ...draft, location: ' ' } }).draft).not.toHaveProperty('location');
  const v1 = { title: 'Họp', date, start: '09:00', end: '10:00' };
  expect(() => parseCalendarDraftRequest({ version: 1, requestId: id, draft: { ...v1, location: 'A3' } })).toThrow();
  expect(() => parseCalendarDraftRequest({ version: 1, requestId: id, draft: v1, review: { warnings: [] } })).toThrow();
  for (const location of [7, null, 'a'.repeat(201)]) expect(() => parseCalendarDraftRequest({ version: 2, requestId: id, draft: { ...draft, location } })).toThrow();
});
it('keeps an untouched location out of the draft and flags only a changed overlong one', () => {
  const long = 'a'.repeat(300);
  expect(changedLocation(long, long)).toBeUndefined(); expect(changedLocation('', long)).toBe(''); expect(changedLocation('')).toBeUndefined();
  expect(validateDraft(draft)).toEqual({}); expect(validateDraft({ ...draft, location: long }).location).toBe('length');
  const initial = formDraftState(draft, {});
  expect(formDraftChanged(initial, formDraftState({ ...draft, location: 'B1' }, {}), false)).toBe(true);
});
it('normalizes model supplied text and ignores unknown warnings', () => {
  expect(proposedLocation(' Phòng\n A3 ')).toBe('Phòng A3'); expect(proposedLocation({})).toBe(''); expect(proposedLocation('a'.repeat(500))).toHaveLength(200);
  expect(knownWarnings(['FUTURE_CODE', 'TIME_NOT_IN_SOURCE'])).toEqual(['TIME_NOT_IN_SOURCE']); expect(knownWarnings('x')).toEqual([]);
});
it.each([
  { frequency: 'daily', interval: 2, count: 5 }, { frequency: 'weekly', interval: 1, weekdays: [1, 3], until: '2027-06-30' },
  { frequency: 'monthly', interval: 1, monthDay: 26 }, { frequency: 'yearly', interval: 1 },
])('accepts a supported repeat %#', rule => expect(reviewRepeat(rule, date)).toEqual({ recurrence: rule, warnings: [] }));
it('holds a misaligned repeat for review and never proposes an unsupported one', () => {
  const rule = { frequency: 'weekly', interval: 1, weekdays: [2, 4] };
  expect(reviewRepeat(rule, date)).toEqual({ warnings: ['RECURRENCE_NEEDS_REVIEW'], proposedRepeat: rule });
  for (const bad of ['RRULE:FREQ=DAILY', { frequency: 'hourly', interval: 1 }, { frequency: 'daily' }, [], 5])
    expect(reviewRepeat(bad, date)).toEqual({ warnings: ['RECURRENCE_NEEDS_REVIEW'] });
  expect(reviewRepeat({ frequency: 'daily', interval: 1 }, date, true)).toEqual({ warnings: ['RECURRENCE_NEEDS_REVIEW'] });
});
it('replaces an end date or count without changing the rest of the rule', () => {
  expect(withRepeatEnd({ frequency: 'daily', interval: 3, count: 4 }, '2027-01-01')).toEqual({ frequency: 'daily', interval: 3, until: '2027-01-01' });
  expect(withRepeatEnd({ frequency: 'daily', interval: 3, until: '2027-01-01' })).toEqual({ frequency: 'daily', interval: 3 });
});
it('carries location and repeat, but never review notes, into device creation', () => {
  const calendar = { id: '1', identity: 'x', name: 'A', timezone: 'UTC', writable: true, localOnly: true }, recurrence = { frequency: 'daily' as const, interval: 1, count: 3 };
  let n = 0; const batch = newCreateBatch('owner', { ...draft, location: ' A3 ', recurrence }, [calendar], [[]], () => String(++n), 'Asia/Ho_Chi_Minh');
  expect(batch.children[0].input).toMatchObject({ location: 'A3', recurrence });
  expect(newCreateBatch('owner', { ...draft, location: ' ' }, [calendar], [[]], () => String(++n), 'Asia/Ho_Chi_Minh').children[0].input).not.toHaveProperty('location');
});
it('accepts old and new document drafts without letting a bad repeat hide the result', () => {
  const item: any = { draftId: 'one', title: 'Họp', date, endDate: date, start: '09:00', end: '10:00', allDay: false, status: 'ready_for_review', missingFields: [], sourceRefs: [{ page: 1, quote: 'Họp', start: 0, end: 3 }] };
  const valid = (change: object) => validCalendarDocumentOutput({ kind: 'calendar-drafts', schemaVersion: 1, source: { documentId: 'd', documentVersion: 1, contentSha256: 'a'.repeat(64), pages: [1] },
    referenceTime: '2026-10-23T00:00:00Z', timezone: 'UTC', provider: 'gemini', model: 't', truncated: false, issues: [], drafts: [{ ...item, ...change }] });
  expect(valid({})).toBe(true); expect(valid({ location: null, recurrence: null, warnings: [] })).toBe(true);
  expect(valid({ location: 'A3', recurrence: 'RRULE:FREQ=DAILY', warnings: ['FUTURE_CODE'] })).toBe(true);
  expect(valid({ location: 'a'.repeat(201) })).toBe(false); expect(valid({ warnings: [1] })).toBe(false);
});
it('routes, writes and confirms native locations only when the key is present', () => {
  const read = (name: string) => readFileSync(resolve(__dirname, '../../../../modules/lens-calendar/android/src/main/java/expo/modules/lenscalendar', name), 'utf8');
  expect(read('LensCalendarModule.kt')).toMatch(/listOf\([^)]*"location"\)\.any/);
  const source = read('DeviceEventOptions.kt');
  expect(source.match(/input\.containsKey\("location"\)/g)).toHaveLength(2);
  expect(source).toContain('values.putNull("eventLocation") else values.put("eventLocation", location)');
});
