import { batchComplete, commonColors, newCreateBatch, runCreateBatch, type BatchAccess, type CreateBatch } from '../model/device-create-batch';
import type { DeviceCalendar } from '../services/device-calendar';
import { setAppTimezonePreference, wallInstant } from '../../../shared/preferences/timezone';
beforeEach(() => setAppTimezonePreference('UTC'));
afterEach(() => setAppTimezonePreference('system'));
const one: DeviceCalendar = { id: '1', identity: 'a'.repeat(64), name: 'Personal', accountName: 'one@example.com', accountType: 'google', timezone: 'UTC', writable: true, localOnly: false };
const two = { ...one, id: '2', identity: 'b'.repeat(64), accountName: 'two@example.com', timezone: 'Asia/Ho_Chi_Minh' };
const draft = { title: 'test', date: '2026-10-17', start: '09:00', end: '10:00' };
let serial = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;
const fresh = () => newCreateBatch('owner', draft, [one, two], [[], []], uuid);
const copy = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const setup = () => {
  let saved: CreateBatch | null = null;
  const store = { save: jest.fn(async (value: CreateBatch) => { saved = copy(value); }), load: async () => saved, clear: async () => { saved = null; } };
  const access = { guard: jest.fn(), preflight: jest.fn(async () => ({})), write: jest.fn(async input => ({ id: `event-${input.calendarId}` })), status: jest.fn(async () => ({ state: 'unknown' })) } satisfies BatchAccess;
  return { store, access, publish: jest.fn() };
};
it('creates independent same-title/time copies with distinct IDs, exact source identities and zones', async () => {
  const batch = fresh(), { store, access, publish } = setup();
  expect(new Set(batch.children.map(child => child.input.clientRequestId)).size).toBe(2);
  const result = await runCreateBatch(batch, store, access, publish);
  expect(batchComplete(result)).toBe(true); expect(access.preflight).toHaveBeenCalledTimes(2); expect(access.write).toHaveBeenCalledTimes(2);
  expect(access.write.mock.calls.map(([input]) => [input.calendarId, input.deviceIdentity, input.timezone, input.title, input.start, input.end]))
    .toEqual([['1', one.identity, 'UTC', 'test', '09:00', '10:00'], ['2', two.identity, 'UTC', 'test', '09:00', '10:00']]);
  expect(batch.children.every(child => child.state === 'pending')).toBe(true);
});
it('freezes one app zone across accounts and preserves it when recovering after setting changes', async () => {
  setAppTimezonePreference('Asia/Ho_Chi_Minh');
  const batch = fresh();
  expect(batch.children.map(c => wallInstant(c.input.date, c.input.start, c.input.timezone))).toEqual(['2026-10-17T02:00:00.000Z', '2026-10-17T02:00:00.000Z']);
  batch.children[0].state = 'done'; batch.children[0].eventId = 'saved';
  setAppTimezonePreference('America/New_York');
  const { store, access, publish } = setup();
  const result = await runCreateBatch(batch, store, access, publish);
  expect(access.write).toHaveBeenCalledTimes(1);
  expect(access.write.mock.calls[0][0].timezone).toBe(batch.children[1].input.timezone);
  expect(result.children[0].eventId).toBe('saved');
});
it('preflights every target before writing any, then retries failed preflight with frozen UUIDs', async () => {
  const batch = fresh(), { store, access, publish } = setup();
  access.preflight.mockRejectedValueOnce(new Error('DEVICE_CALENDAR_PERMISSION_REQUIRED'));
  const blocked = await runCreateBatch(batch, store, access, publish);
  expect(access.write).not.toHaveBeenCalled(); expect(access.preflight).toHaveBeenCalledTimes(2); expect(blocked.children[0].state).toBe('failed');
  const done = await runCreateBatch(blocked, store, access, publish);
  expect(batchComplete(done)).toBe(true); expect(access.write.mock.calls.map(([input]) => input.clientRequestId)).toEqual(batch.children.map(child => child.input.clientRequestId));
});
it('preserves partial success and never re-inserts done or unknown copies on retry', async () => {
  const { store, access, publish } = setup(); access.write.mockRejectedValueOnce(new Error('DEVICE_CALENDAR_UNKNOWN_RESULT'));
  const partial = await runCreateBatch(fresh(), store, access, publish);
  expect(partial.children.map(child => child.state)).toEqual(['unknown', 'done']);
  access.write.mockClear();
  const checked = await runCreateBatch(partial, store, access, publish);
  expect(access.status).toHaveBeenCalledTimes(1); expect(access.write).not.toHaveBeenCalled(); expect(checked.children[1].eventId).toBe('event-2');
});
it('recovers interrupted sending with read-only native status and resumes only unsent children', async () => {
  const batch = fresh(), { store, access, publish } = setup(); batch.children[0].state = 'sending';
  access.status.mockResolvedValue({ state: 'done', id: 'existing' } as any);
  const result = await runCreateBatch(batch, store, access, publish);
  expect(result.children[0].eventId).toBe('existing'); expect(access.write).toHaveBeenCalledTimes(1);
  expect(access.write).toHaveBeenCalledWith(batch.children[1].input);
});
it('keeps missing/expired native journal results unknown instead of treating them as absent', async () => {
  const batch = fresh(), { store, access, publish } = setup(); batch.children.forEach(child => { child.state = 'sending'; });
  await runCreateBatch(batch, store, access, publish);
  expect(access.status).toHaveBeenCalledTimes(2); expect(access.write).not.toHaveBeenCalled(); expect(access.preflight).not.toHaveBeenCalled();
});
it('blocks all writes when initial persistence fails', async () => {
  const { store, access, publish } = setup(); store.save.mockRejectedValue(new Error('storage full'));
  await expect(runCreateBatch(fresh(), store, access, publish)).rejects.toThrow('storage full'); expect(access.write).not.toHaveBeenCalled();
});
it('leaves durable sending if saving completion fails and recovers without reinsertion', async () => {
  const batch = fresh(), { store, access, publish } = setup();
  const original = store.save.getMockImplementation()!;
  store.save.mockImplementation(async value => { if (value.children[0].state === 'done') throw new Error('storage full'); await original(value); });
  await expect(runCreateBatch(batch, store, access, publish)).rejects.toThrow('storage full');
  const saved = (await store.load())!; expect(saved.children[0].state).toBe('sending');
  store.save.mockImplementation(original); access.status.mockResolvedValue({ state: 'done', id: 'event-1' } as any); access.write.mockClear();
  await runCreateBatch(saved, store, access, publish); expect(access.write).toHaveBeenCalledTimes(1); expect(access.write).toHaveBeenCalledWith(batch.children[1].input);
});
it('stops untouched destinations after owner/source guard changes and preserves done child', async () => {
  const { store, access, publish } = setup(); let valid = true;
  access.guard.mockImplementation(() => { if (!valid) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED'); });
  access.write.mockImplementation(async input => { valid = false; return { id: input.calendarId }; });
  await expect(runCreateBatch(fresh(), store, access, publish)).rejects.toThrow('SOURCE_CHANGED');
  expect(access.write).toHaveBeenCalledTimes(1); expect((await store.load())!.children.map(child => child.state)).toEqual(['done', 'pending']);
});
it('sequences native writes and publishes sending before each provider call', async () => {
  const { store, access, publish } = setup(); let active = 0, maximum = 0;
  access.write.mockImplementation(async input => { active++; maximum = Math.max(maximum, active); expect((await store.load())!.children.find(child => child.input.clientRequestId === input.clientRequestId)?.state).toBe('sending'); await Promise.resolve(); active--; return { id: input.calendarId }; });
  await runCreateBatch(fresh(), store, access, publish); expect(maximum).toBe(1);
});
it('maps the same RGB to account-specific keys and preserves all-day/recurrence payloads', () => {
  const palettes = [[{ key: 'one-blue', color: '#039be5', name: 'Blue' }], [{ key: 'two-blue', color: '#039BE5', name: 'Sky' }]];
  expect(commonColors(palettes)).toEqual([{ key: '#039BE5', color: '#039BE5', name: 'Blue' }]);
  const recurrence = { frequency: 'daily' as const, interval: 1 };
  const batch = newCreateBatch('owner', { ...draft, allDay: true, endDate: '2026-10-18', recurrence, colorKey: '#039BE5' }, [one, two], palettes, uuid);
  expect(batch.children.map(child => child.input.colorKey)).toEqual(['one-blue', 'two-blue']);
  expect(batch.children.every(child => child.input.allDay && child.input.endDate === '2026-10-18' && child.input.recurrence?.frequency === 'daily')).toBe(true);
});
it('does not share keys across disjoint palettes or silently substitute unsupported RGB', () => {
  const palettes = [[{ key: '1', color: '#039BE5', name: 'Blue' }], [{ key: '1', color: '#FF0000', name: 'Red' }]];
  expect(commonColors(palettes)).toEqual([]);
  expect(() => newCreateBatch('owner', { ...draft, colorKey: '#039BE5' }, [one, two], palettes, uuid)).toThrow('COLOR_INVALID');
});
it.each([{ targets: [] }, { targets: [one, { ...one, id: '3' }] }, { targets: [{ ...one, writable: false }] }])('refuses empty, duplicate-account or read-only targets', ({ targets }) => {
  expect(() => newCreateBatch('owner', draft, targets, [], uuid)).toThrow('SELECTION_REQUIRED');
});
it('allows same email under distinct account types but rejects colliding request UUIDs', () => {
  expect(fresh().children).toHaveLength(2);
  expect(newCreateBatch('owner', draft, [one, { ...two, accountName: one.accountName, accountType: 'exchange' }], [], uuid).children).toHaveLength(2);
  expect(() => newCreateBatch('owner', draft, [one, two], [], () => 'same')).toThrow('OPERATION_CONFLICT');
});

it('recovers an Android event with an unconfirmed reminder without creating it again', async () => {
  const batch = newCreateBatch('owner', { ...draft, reminderMinutes: 15 }, [one], [[]], uuid);
  batch.children[0].state = 'sending';
  const { store, access, publish } = setup();
  const status = jest.fn(async () => ({ state: 'done', id: 'saved-event', reminderUnconfirmed: true }));
  const result = await runCreateBatch(batch, store, { ...access, status }, publish);
  expect(status).toHaveBeenCalledWith(expect.objectContaining({ reminderMinutes: 15 }));
  expect(result.children[0]).toMatchObject({ state: 'done', eventId: 'saved-event', reminderUnconfirmed: true });
  expect(access.write).not.toHaveBeenCalled();
});
