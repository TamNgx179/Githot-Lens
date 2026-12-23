import { confirmedRequest, saveConfirmed, type ConfirmedPorts } from '../services/confirmed-saver';
import { DraftLedger } from '../services/draft-ledger';
import { parseDrafts, type ZaloDraft } from '../services/zalo-api';

const id = 'a'.repeat(32), phone = { id: '7', identity: 'b'.repeat(64), name: 'Phone', timezone: 'UTC', writable: true, localOnly: true };
const item = (change: Partial<ZaloDraft> = {}): ZaloDraft => ({ id, expiresAt: Date.now() + 1e8, approved: true, draft: { title: 'Họp', date: '2026-12-28', endDate: '2026-12-28', start: '09:00', end: '10:00', allDay: false }, ...change });
const setup = (change: { source?: string | null; selection?: unknown; ports?: Partial<ConfirmedPorts> } = {}) => {
  const disk = new Map<string, string>(), storage = { getItemAsync: async (key: string) => disk.get(key) ?? null, setItemAsync: async (key: string, value: string) => { disk.set(key, value); }, deleteItemAsync: async (key: string) => { disk.delete(key); } };
  const ledger = new DraftLedger('u', storage), write = jest.fn(async (_owner: string, _input: any, guard: () => void) => { guard(); });
  const values: Record<string, string | null> = { 'lens-calendar-source-u': change.source === undefined ? 'device' : change.source, 'lens-device-calendar-u': change.selection === null ? null : JSON.stringify(change.selection ?? { version: 2, calendars: [phone], destinationId: '7' }) };
  const ports: ConfirmedPorts = { read: async key => values[key], active: () => true, calendars: async () => [phone], preflight: jest.fn(async () => undefined), write, ...change.ports };
  return { ledger, ports, write, storage, run: (items = [item()], target = ledger) => saveConfirmed('u', items, target, ports) };
};

it('saves a confirmed schedule to the chosen device calendar in Vietnam time', async () => {
  const { run, write, ledger } = setup(); expect(await run()).toHaveLength(1);
  expect(write.mock.calls[0][1]).toMatchObject({ title: 'Họp', start: '09:00', timezone: 'Asia/Ho_Chi_Minh', calendarId: '7', deviceIdentity: phone.identity, confirmed: true, clientRequestId: confirmedRequest(id) });
  expect(ledger.state(id)).toBe('saved'); expect(await run()).toEqual([]); expect(write).toHaveBeenCalledTimes(1);
});
it.each([
  ['Google is the chosen source', { source: 'google' }], ['nothing was chosen yet', { source: null }], ['no calendar was chosen', { selection: null }],
  ['only viewing is set up', { selection: { version: 2, calendars: [phone], destinationId: null } }], ['the calendar is gone', { ports: { calendars: async () => [] } }],
  ['the calendar became read-only', { ports: { calendars: async () => [{ ...phone, writable: false }] } }], ['the app is in the background', { ports: { active: () => false } }],
  ['writing is not allowed', { ports: { preflight: async () => { throw new Error('DEVICE_CALENDAR_PERMISSION_REQUIRED'); } } }],
])('leaves it for review when %s', async (_name, change) => {
  const { run, write, ledger } = setup(change as any); expect(await run()).toEqual([]); expect(write).not.toHaveBeenCalled(); expect(ledger.state(id)).toBeUndefined();
});
it('never saves drafts that were not confirmed, are shared, incomplete or open in the form', async () => {
  const { run, write, ledger } = setup(); ledger.begin('c'.repeat(32), Date.now() + 1e8, () => 'form');
  await run([item({ approved: undefined }), item({ id: 'c'.repeat(32) }), item({ id: 'd'.repeat(32), draft: { ...item().draft, start: '', end: '' } }), item({ id: 'not-hex' })]); expect(write).not.toHaveBeenCalled();
  const raw = { id, expiresAt: new Date(Date.now() + 1e8).toISOString(), approved: true, draft: { title: 'x', date: '2026-12-28', start: '09:00', end: '10:00' } };
  expect(parseDrafts({ items: [raw] })[0].approved).toBe(true); expect(parseDrafts({ items: [{ ...raw, sharedBy: 'An' }] })[0]).not.toHaveProperty('approved'); expect(parseDrafts({ items: [{ ...raw, approved: 'yes' }] })[0]).not.toHaveProperty('approved');
});
it('repeats an interrupted save with the same request, and reports an uncertain one', async () => {
  const { run, write, storage } = setup(); write.mockRejectedValueOnce(new Error('DEVICE_CALENDAR_UNKNOWN_RESULT')); expect(await run()).toEqual([]);
  const restarted = new DraftLedger('u', storage); await restarted.load(); expect(restarted.state(id)).toBe('saving');
  expect(await run([item()], restarted)).toHaveLength(1); expect(write.mock.calls[1][1]).toEqual(write.mock.calls[0][1]);
});
it('tries again later when the app is left before writing', async () => {
  let active = true; const { run, write, ledger } = setup({ ports: { active: () => active } }); write.mockImplementationOnce(async (_o, _i, guard) => { active = false; guard(); });
  expect(await run()).toEqual([]); expect(ledger.state(id)).toBe('failed'); active = true; expect(await run()).toHaveLength(1);
});
