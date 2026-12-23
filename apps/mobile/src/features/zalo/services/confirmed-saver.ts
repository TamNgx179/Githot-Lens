import { newCreateBatch } from '../../calendar/model/device-create-batch';
import { restoreSelection, sameCalendar } from '../../calendar/model/device-selection';
import type { DeviceCalendar } from '../../calendar/services/device-calendar';
import type { CalendarWrite } from '../../calendar/services/calendar-api';
import type { DraftLedger } from './draft-ledger';
import type { ZaloDraft } from './zalo-api';

/** The bot shows and confirms Vietnam time, whatever zone the phone or the app uses. */
export const ZALO_ZONE = 'Asia/Ho_Chi_Minh';
export type ConfirmedPorts = {
  read(key: string): Promise<string | null>;
  /** False when the account changed or the app left the foreground. */
  active(): boolean;
  calendars(): Promise<DeviceCalendar[]>;
  preflight(owner: string, input: CalendarWrite): Promise<unknown>;
  write(owner: string, input: CalendarWrite, guard: () => void): Promise<unknown>;
};
/** Derived from the draft, so the native journal recognises a repeated save after a crash. */
export const confirmedRequest = (id: string) => /^[a-f0-9]{32}$/.test(id) ? `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}` : null;
const BATCH = '00000000-0000-4000-8000-000000000001';

/** Saves drafts the person confirmed in Zalo to the device calendar they chose for new events.
 * Without a chosen calendar, permission or complete details the draft stays for review. Never asks for anything. */
export async function saveConfirmed(owner: string, items: ZaloDraft[], ledger: DraftLedger, ports: ConfirmedPorts): Promise<ZaloDraft[]> {
  const saved: ZaloDraft[] = [], ready = items.filter(item => {
    const request = confirmedRequest(item.id), state = ledger.state(item.id);
    // A draft open in the form, or being saved from it, belongs to the form.
    return item.approved && request && (!state || state === 'failed' || state === 'saving' && ledger.request(item.id) === request);
  });
  if (!ready.length || !ports.active() || await ports.read(`lens-calendar-source-${owner}`) !== 'device') return saved;
  const stored = await ports.read(`lens-device-calendar-${owner}`); if (!stored) return saved;
  const selection = restoreSelection(stored), chosen = selection.calendars.find(item => item.id === selection.destinationId);
  const target = chosen && (await ports.calendars()).find(item => sameCalendar(item, chosen) && item.writable);
  if (!target) return saved;
  const guard = () => { if (!ports.active()) throw new Error('DEVICE_CALENDAR_APP_INACTIVE'); };
  for (const item of ready) {
    const request = confirmedRequest(item.id)!, again = ledger.state(item.id) === 'saving', ids = [BATCH, request];
    try {
      const [{ input }] = newCreateBatch(owner, item.draft, [target], [[]], () => ids.shift()!, ZALO_ZONE).children;
      guard(); if (!again) await ports.preflight(owner, input);
      guard(); if (ledger.begin(item.id, item.expiresAt, () => request) !== request) continue;
      await ledger.report(request, 'started');
      await ports.write(owner, input, guard);
      await ledger.report(request, 'saved'); saved.push(item);
    } catch (cause) {
      // Stopped before the calendar was touched: try again next time. Otherwise the list asks the person to check the calendar.
      if (!again && /APP_INACTIVE/.test((cause as Error)?.message ?? '')) await ledger.report(request, 'failed');
    }
  }
  return saved;
}
