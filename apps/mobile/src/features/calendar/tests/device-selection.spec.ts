import { accountKey, calendarLabel, nativeVisible, readCalendars, restoreSelection, sameCalendar, validateSelection } from '../model/device-selection';
import type { DeviceCalendar } from '../services/device-calendar';
const first: DeviceCalendar = { id: '1', identity: 'a'.repeat(64), name: 'Work', timezone: 'UTC', writable: true, localOnly: false, accountName: 'one@example.com', accountType: 'com.google' };
const second = { ...first, id: '2', identity: 'b'.repeat(64), accountName: 'two@example.com' };
it('respects native enabled/visible flags without treating another account as a write destination', () => {
  expect(nativeVisible({ ...first, visible: true, syncEvents: true })).toBe(true);
  expect(nativeVisible({ ...first, visible: false, syncEvents: true })).toBe(false);
  expect(nativeVisible({ ...first, visible: true, syncEvents: false })).toBe(false);
  expect(nativeVisible({ ...first, visible: true, syncEvents: false, localOnly: true })).toBe(true);
  for (const mode of ['all', 'filtered']) expect(restoreSelection(JSON.stringify({ version: 2, calendars: [first], destinationId: first.id, viewMode: mode })).viewMode).toBe(mode);
  expect(() => restoreSelection(JSON.stringify({ version: 2, calendars: [first], destinationId: first.id, viewMode: 'arbitrary' }))).toThrow();
});
it('migrates the old single binding without selecting any other account', () => {
  expect(restoreSelection(JSON.stringify(first))).toEqual({ version: 2, calendars: [first], destinationId: '1' });
  expect(restoreSelection(JSON.stringify({ ...first, writable: false })).destinationId).toBeNull();
});
it('roundtrips a versioned selection and optional writable destination', () => {
  for (const destinationId of ['1', null]) {
    const input = { version: 2, calendars: [first, second], destinationId };
    expect(restoreSelection(JSON.stringify(input))).toEqual(input);
  }
});
it.each([
  { version: 2, calendars: [], destinationId: null },
  { version: 2, calendars: [first, first], destinationId: '1' },
  { version: 2, calendars: [first], destinationId: '2' },
  { version: 2, calendars: [{ ...first, identity: 'invalid' }], destinationId: '1' },
  { version: 2, calendars: [{ ...first, writable: false }], destinationId: '1' },
])('rejects invalid persisted selection %#', input => expect(() => restoreSelection(JSON.stringify(input))).toThrow('SOURCE_CHANGED'));
it('revalidates identity and permission without matching by display name', () => {
  expect(validateSelection([first, second], '2', [first, second]).destinationId).toBe('2');
  expect(() => validateSelection([first], '1', [second])).toThrow('SOURCE_CHANGED');
  expect(() => validateSelection([first], '1', [{ ...first, identity: second.identity }])).toThrow('SOURCE_CHANGED');
  expect(() => validateSelection([first], '1', [{ ...first, writable: false }])).toThrow('READ_ONLY');
  expect(() => validateSelection([], null, [first])).toThrow('SELECTION_REQUIRED');
  expect(() => validateSelection([first, first], '1', [first])).toThrow('SELECTION_REQUIRED');
  expect(sameCalendar(first, { ...first, name: 'Renamed' })).toBe(true);
});
it('distinguishes account type, does not infer email from calendar name, and groups local calendars', () => {
  expect(accountKey(first)).not.toBe(accountKey({ ...first, accountType: 'exchange' }));
  expect(accountKey(first)).not.toBe(accountKey(second));
  expect(accountKey({ ...first, localOnly: true })).toBe(accountKey({ ...second, localOnly: true }));
  expect(calendarLabel(first)).toBe('one@example.com · Work');
  expect(calendarLabel({ ...first, localOnly: true })).toBe('Work');
  const duplicate = { ...second, accountName: first.accountName, accountType: 'exchange' };
  expect(calendarLabel(first, [first, duplicate])).toContain('com.google · #1');
  expect(calendarLabel(duplicate, [first, duplicate])).toContain('exchange · #2');
});
it('limits calendar reads to three and retains successes alongside individual failures', async () => {
  let active = 0, peak = 0;
  const items = Array.from({ length: 8 }, (_, index) => ({ ...first, id: String(index) }));
  const result = await readCalendars(items, async item => {
    active++; peak = Math.max(peak, active);
    await Promise.resolve(); active--;
    if (item.id === '3') throw new Error('offline');
    return item.id;
  });
  expect(peak).toBe(3); expect(result).toHaveLength(8);
  expect(result[3]).toEqual({ calendar: items[3], error: expect.any(Error) });
  expect(result[7]).toEqual({ calendar: items[7], value: '7' });
});
