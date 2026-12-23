import { requireOptionalNativeModule } from 'expo-modules-core';
import { calendarOwnerStorage } from '../../calendar/services/calendar-owner-storage';
import { createZaloApi } from './zalo-api';
import { DraftLedger } from './draft-ledger';

export const zaloApi = createZaloApi(process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:3000');
const ledgers = new Map<string, DraftLedger>();
export function zaloLedger(owner: string): DraftLedger {
  let value = ledgers.get(owner);
  if (!value) { value = new DraftLedger(owner, calendarOwnerStorage(owner)); ledgers.set(owner, value); }
  return value;
}
/** Null on builds without the native function; the code stays selectable there. */
export function codeCopier(): ((text: string) => Promise<void>) | null {
  const native = requireOptionalNativeModule<{ copyText?(text: string): Promise<void> }>('LensCalendar');
  return native?.copyText ? text => native.copyText!(text) : null;
}
