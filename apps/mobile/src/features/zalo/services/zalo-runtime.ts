import { calendarOwnerStorage } from '../../calendar/services/calendar-owner-storage';
import { createZaloApi } from './zalo-api';
import { AppState } from 'react-native';
import { deviceCalendar } from '../../calendar/services/device-calendar';
import { saveConfirmed } from './confirmed-saver';
import type { ZaloDraft } from './zalo-api';
import { DraftLedger } from './draft-ledger';

export const zaloApi = createZaloApi(process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:3000');
const ledgers = new Map<string, DraftLedger>();
export function zaloLedger(owner: string): DraftLedger {
  let value = ledgers.get(owner);
  if (!value) { value = new DraftLedger(owner, calendarOwnerStorage(owner)); ledgers.set(owner, value); }
  return value;
}

const running = new Map<string, Promise<void>>(), listeners = new Set<(items: ZaloDraft[]) => void>();
export const onConfirmedSaved = (listener: (items: ZaloDraft[]) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
/** One run per account at a time; the calendar list and the app shell both wait for the same run. */
export function autoSaveConfirmed(owner: string, items: ZaloDraft[], current: () => boolean): Promise<void> {
  const existing = running.get(owner);
  if (existing) return existing;
  const storage = calendarOwnerStorage(owner), run = saveConfirmed(owner, items, zaloLedger(owner), {
    read: key => storage.getItemAsync(key), active: () => current() && AppState.currentState === 'active', calendars: () => deviceCalendar.calendars(),
    preflight: (id, input) => deviceCalendar.preflightCreate(id, input), write: (id, input, guard) => deviceCalendar.write(id, input, guard),
  }).then(saved => { if (saved.length) listeners.forEach(listener => listener(saved)); }).catch(() => undefined).finally(() => { running.delete(owner); });
  running.set(owner, run); return run;
}
