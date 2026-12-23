jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async (key: string) => mockRows.get(key) ?? null), setItemAsync: jest.fn(async (key: string, value: string) => { mockRows.set(key, value); }), deleteItemAsync: jest.fn(async (key: string) => { mockRows.delete(key); }) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => uuid() }));
import { editComplete, newEditBatch, runEditBatch, type EditBatch } from '../model/linked-edit';
import { deviceEditStore } from '../services/device-batch-store';
import { eventLinkKeys, eventLinks } from '../services/event-links';
const mockRows = new Map<string, string>(); let serial = 0;
function uuid() { return '00000000-0000-4000-8000-' + String(++serial).padStart(12, '0'); }
const calendar = (id: string) => ({ id, identity: id.repeat(64).slice(0, 64), name: 'C' + id, timezone: 'UTC', writable: true, localOnly: false });
const [a, b, c] = ['1', '2', '3'].map(calendar);
const before = { title: 'Họp', date: '2026-12-28', endDate: '2026-12-28', start: '09:00', end: '10:00', allDay: false, location: 'A1', note: '', recurrence: null, editable: true, reminderMinutes: 10, colorKey: 'red-1', eventTimezone: 'UTC' };
let rows: Record<string, any>, journal: Map<string, string>, writes: any[], failures: Record<string, string>, saved: EditBatch[], active: boolean;
const input = (change = {}) => ({ clientRequestId: uuid(), confirmed: true as const, calendarId: '1', deviceIdentity: a.identity, generation: 0, eventId: '11', etag: 'v1', title: 'Họp mới', date: '2026-12-29', endDate: '2026-12-29', start: '14:00', end: '15:00', allDay: false, timezone: 'UTC', recurrence: null, ...change });
const access = {
  guard: () => { if (!active) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED'); }, zone: () => 'UTC', uuid,
  inspect: async (item: any) => { if (!rows[item.id]) throw new Error('DEVICE_CALENDAR_REMOVED'); return { ...rows[item.id] }; },
  colors: async (item: any) => [{ key: 'blue-' + item.id, color: item.id === '3' ? '#FF0000' : '#0000FF', name: '' }],
  // Mirrors the native journal: the same request is applied once and answered again from the record.
  write: async (value: any) => {
    const known = journal.get(value.clientRequestId); if (known) { expect(JSON.stringify(value)).toBe(known); return { id: value.eventId }; }
    if (failures[value.calendarId]) throw new Error(failures[value.calendarId]);
    const row = rows[value.calendarId]; if (row.etag !== value.etag) throw new Error('DEVICE_CALENDAR_CONFLICT');
    const { clientRequestId, eventId, calendarId, ...content } = value; writes.push(value); journal.set(clientRequestId, JSON.stringify(value));
    Object.assign(row, content, { etag: row.etag + '+', location: value.location ?? row.location }); return { id: eventId };
  },
};
const store = { save: async (batch: EditBatch) => { saved.push(JSON.parse(JSON.stringify(batch))); } };
const batch = (change = {}, rgb?: string, copies = [b, c]) => newEditBatch('owner', input(change), { ...before, id: 'x', nativeId: '11', etag: 'v1' } as any, a, copies.map(item => ({ calendar: item, eventId: item.id + '1' })), uuid, rgb);
const run = (value: EditBatch) => runEditBatch(value, store, access as any, () => {});
const states = (value: EditBatch) => value.children.map(child => child.error ? child.state + ':' + child.error.replace('DEVICE_CALENDAR_', '') : child.state);
beforeEach(() => { rows = Object.fromEntries([a, b, c].map(item => [item.id, { ...before, id: item.id + '1', etag: 'v1', colorKey: 'red-' + item.id }])); journal = new Map(); writes = []; failures = {}; saved = []; active = true; mockRows.clear(); });

it('updates the opened event first, then each copy with its own etag and IDs, leaving untouched color and reminder alone', async () => {
  rows['2'].etag = 'own'; const result = await run(batch({ reminderMinutes: 10, colorKey: 'red-1' }));
  expect(states(result)).toEqual(['done', 'done', 'done']); expect(editComplete(result)).toBe(true); expect(writes.map(value => value.calendarId)).toEqual(['1', '2', '3']);
  expect(writes[1]).toMatchObject({ eventId: '21', etag: 'own', deviceIdentity: b.identity, title: 'Họp mới', start: '14:00' });
  expect(writes[1]).not.toHaveProperty('colorKey'); expect(writes[1]).not.toHaveProperty('reminderMinutes');
});
it('maps a new color by RGB and never sends another account key', async () => {
  const result = await run(batch({ colorKey: 'blue-1' }, '#0000ff'));
  expect(writes[1].colorKey).toBe('blue-2'); expect(writes[2]).not.toHaveProperty('colorKey'); expect(result.children[2].kept).toEqual(['color']);
});
it('leaves changed, deleted and read-only copies alone and finishes the others', async () => {
  const d = { ...calendar('4'), writable: false }; rows['4'] = { ...before, etag: 'v1', editable: false }; rows['2'].start = '08:00'; delete rows['3'];
  const e = calendar('5'); rows['5'] = { ...before, etag: 'v1' };
  const result = await run(batch({}, undefined, [b, c, d, e]));
  expect(states(result)).toEqual(['done', 'skipped:CONFLICT', 'skipped:REMOVED', 'skipped:READ_ONLY', 'done']); expect(rows['2'].start).toBe('08:00'); expect(editComplete(result)).toBe(true);
});
it('does not overwrite a different reminder', async () => {
  rows['2'].reminderMinutes = 30; const result = await run(batch({ reminderMinutes: null }));
  expect(writes[1]).not.toHaveProperty('reminderMinutes'); expect(result.children[1].kept).toEqual(['reminder']); expect(writes[2].reminderMinutes).toBeNull();
});
it('changes no copy when the opened event is refused', async () => {
  rows['1'].etag = 'newer'; expect(states(await run(batch()))).toEqual(['skipped:CONFLICT', 'skipped', 'skipped']); expect(writes).toHaveLength(0);
});
it('keeps a partial failure retryable without repeating the finished calendars', async () => {
  failures['2'] = 'DEVICE_CALENDAR_PERMISSION_REQUIRED'; const result = await run(batch());
  expect(states(result)).toEqual(['done', 'failed:PERMISSION_REQUIRED', 'done']); expect(editComplete(result)).toBe(false);
  failures = {}; const again = await run(saved.at(-1)!); expect(states(again)).toEqual(['done', 'done', 'done']); expect(writes.map(value => value.calendarId)).toEqual(['1', '3', '2']);
});
it.each([0, 1])('resumes after the app stopped between writing calendar %s and storing its result, without a second write', async index => {
  const crash = { save: async (value: EditBatch) => { if (value.children[index].state === 'done') throw new Error('killed'); saved.push(JSON.parse(JSON.stringify(value))); } };
  await expect(runEditBatch(batch(), crash, access as any, () => {})).rejects.toThrow('killed');
  expect(saved.at(-1)!.children[index].state).toBe('sending');
  expect(states(await run(saved.at(-1)!))).toEqual(['done', 'done', 'done']); expect(writes.map(value => value.calendarId)).toEqual(['1', '2', '3']);
});
it('reports an unconfirmed write as unknown unless the event already shows the change', async () => {
  failures['2'] = 'DEVICE_CALENDAR_UNKNOWN_RESULT'; const result = await run(batch()); expect(states(result)).toEqual(['done', 'unknown:UNKNOWN_RESULT', 'done']);
  Object.assign(rows['2'], { title: 'Họp mới', date: '2026-12-29', endDate: '2026-12-29', start: '14:00', end: '15:00' });
  expect(states(await run(result))).toEqual(['done', 'done', 'done']); expect(writes.filter(value => value.calendarId === '2')).toHaveLength(0);
});
it('stops before the next calendar when the account changes', async () => {
  const value = batch(), write = access.write;
  await expect(runEditBatch(value, store, { ...access, write: async (request: any) => { const result = await write(request); active = false; return result; } } as any, () => {})).rejects.toThrow('SOURCE_CHANGED');
  expect(writes).toHaveLength(1); expect(saved.at(-1)!.children.map(child => child.state)).toEqual(['done', 'pending', 'pending']);
});
it('refuses a one-occurrence edit', () => { expect(() => batch({ scope: 'instance' })).toThrow('SELECTION_REQUIRED'); });
it('stores and restores unfinished progress for its own account only', async () => {
  const value = batch(); await deviceEditStore('owner').save(value); expect(await deviceEditStore('owner').load()).toEqual(value); expect(await deviceEditStore('other').load()).toBeNull();
  await deviceEditStore('owner').clear(); expect([...mockRows.keys()].filter(key => key.startsWith('lens-edit-batch'))).toEqual([]);
});
it('stores IDs only per account, merges a completed batch and forgets removed copies', async () => {
  const link = (item: typeof a, eventId: string) => ({ calendarId: item.id, identity: item.identity, eventId }), links = eventLinks('links-a');
  await links.add([link(a, '11')]); expect(await links.load()).toEqual([]);
  await links.add([link(a, '11'), link(b, '21')]); await links.add([link(a, '11'), link(b, '21'), link(c, '31')]);
  expect(await links.load()).toEqual([[link(a, '11'), link(b, '21'), link(c, '31')]]); expect(await eventLinks('links-b').load()).toEqual([]);
  await links.remove([link(b, '21')]); expect(await links.load()).toEqual([[link(a, '11'), link(c, '31')]]); await links.remove([link(c, '31')]); expect(await links.load()).toEqual([]);
  mockRows.set(eventLinkKeys('links-a')[3], '{broken'); await links.add([link(a, '1'), link(b, '2')]); expect(await links.load()).toHaveLength(1);
});
it('keeps link pages small and reuses the oldest page when full', async () => {
  const links = eventLinks('many'); for (let i = 1; i <= 1500; i++) await links.add([{ calendarId: '1', identity: a.identity, eventId: String(i) }, { calendarId: '2', identity: b.identity, eventId: String(i) }]);
  const groups = await links.load(); expect(groups.length).toBeGreaterThan(500); expect(groups.some(group => group[0].eventId === '1500')).toBe(true);
  expect(Math.max(...[...mockRows.values()].map(value => value.length))).toBeLessThanOrEqual(1800);
});
