import type { CalendarWrite } from '../services/calendar-api';
import type { DeviceCalendar } from '../services/device-calendar';
import type { CalendarColor } from './calendar-options';
import { accountKey } from './device-selection';
import { validateDraft, type CalendarDraft } from './calendar-model';
import { appTimezone, wallInstant } from '../../../shared/preferences/timezone';

export type CreateChild = { calendar: DeviceCalendar; input: CalendarWrite; state: 'pending' | 'sending' | 'done' | 'failed' | 'unknown'; eventId?: string; error?: string; reminderUnconfirmed?: boolean };
export type CreateBatch = { version: 1; id: string; owner: string; createdAt: number; children: CreateChild[] };
export type BatchStore = { save(batch: CreateBatch): Promise<void>; load(): Promise<CreateBatch | null>; clear(): Promise<void> };
export type BatchAccess = {
  guard(): void;
  preflight(input: CalendarWrite): Promise<unknown>;
  write(input: CalendarWrite): Promise<{ id: string; reminderUnconfirmed?: boolean }>;
  status(input: CalendarWrite): Promise<{ state: string; id?: string; reminderUnconfirmed?: boolean }>;
};

/** Keys are scoped to an account; only the RGB choice is shared across destinations. */
export function commonColors(palettes: CalendarColor[][]): CalendarColor[] {
  if (!palettes.length) return [];
  const rgb = (value: string) => /^#[a-f\d]{6}$/i.test(value) ? value.toUpperCase() : '';
  return palettes[0].filter((color, index, all) => rgb(color.color) && all.findIndex(other => rgb(other.color) === rgb(color.color)) === index &&
    palettes.every(palette => palette.some(other => rgb(other.color) === rgb(color.color))))
    .map(color => ({ ...color, key: rgb(color.color), color: rgb(color.color) }));
}

export function newCreateBatch(owner: string, draft: CalendarDraft, targets: DeviceCalendar[], palettes: CalendarColor[][], uuid: () => string, timezone = appTimezone()): CreateBatch {
  if (!draft.allDay) { wallInstant(draft.date, draft.start, timezone); wallInstant(draft.endDate || draft.date, draft.end, timezone); }
  if (!owner || !targets.length || targets.length > 100 || targets.some(item => !item.writable) ||
    new Set(targets.map(accountKey)).size !== targets.length || new Set(targets.map(item => item.id)).size !== targets.length || Object.keys(validateDraft(draft)).length)
    throw new Error('DEVICE_CALENDAR_SELECTION_REQUIRED');
  const batch: CreateBatch = { version: 1, id: uuid(), owner, createdAt: Date.now(), children: targets.map((calendar, index) => {
    const key = draft.colorKey == null ? null : palettes[index]?.find(color => color.color.toUpperCase() === draft.colorKey?.toUpperCase())?.key;
    if (draft.colorKey != null && !key) throw new Error('DEVICE_CALENDAR_COLOR_INVALID');
    const { location, ...content } = JSON.parse(JSON.stringify(draft)) as CalendarDraft;
    return { calendar: { ...calendar }, state: 'pending', input: { ...content, ...(location?.trim() ? { location: location.trim() } : {}), allDay: Boolean(draft.allDay),
      colorKey: key, clientRequestId: uuid(), confirmed: true, calendarId: calendar.id, deviceIdentity: calendar.identity, timezone, generation: 0 } };
  }) };
  if (new Set([batch.id, ...batch.children.map(child => child.input.clientRequestId)]).size !== targets.length + 1) throw new Error('DEVICE_CALENDAR_OPERATION_CONFLICT');
  return batch;
}

export const batchComplete = (batch: CreateBatch) => batch.children.every(child => child.state === 'done');
const errorCode = (cause: unknown) => (cause as Error)?.message?.match(/DEVICE_CALENDAR_[A-Z_]+/)?.[0] || 'DEVICE_CALENDAR_UNAVAILABLE';

/** Persist 'sending' before crossing the provider boundary. Never replay an uncertain insert. */
export async function runCreateBatch(initial: CreateBatch, store: BatchStore, access: BatchAccess, publish: (batch: CreateBatch) => void) {
  let batch: CreateBatch = JSON.parse(JSON.stringify(initial));
  const save = async () => { await store.save(batch); publish(JSON.parse(JSON.stringify(batch))); };
  access.guard();
  // A previous process might have died after provider insertion and before saving its result.
  for (const child of batch.children) if (child.state === 'sending' || child.state === 'unknown') {
    child.state = 'unknown';
    try { const status = await access.status(child.input); if (status.state === 'done' && status.id) { child.state = 'done'; child.eventId = status.id; child.reminderUnconfirmed = status.reminderUnconfirmed; delete child.error; } }
    catch (cause) { child.error = errorCode(cause); }
  }
  await save();
  let invalid = false;
  for (const child of batch.children.filter(item => item.state === 'pending' || item.state === 'failed')) {
    try { access.guard(); await access.preflight(child.input); child.state = 'pending'; delete child.error; }
    catch (cause) { child.state = 'failed'; child.error = errorCode(cause); invalid = true; }
  }
  await save();
  if (invalid) return batch; // Validate every destination before the first insert.
  for (const child of batch.children) {
    if (child.state !== 'pending') continue;
    access.guard();
    child.state = 'sending'; await save();
    try {
      access.guard();
    } catch (cause) {
      child.state = 'failed'; child.error = errorCode(cause); await save(); return batch;
    }
    try { const result = await access.write(child.input); child.state = 'done'; child.eventId = result.id; child.reminderUnconfirmed = result.reminderUnconfirmed; delete child.error; }
    catch (cause) { child.state = 'unknown'; child.error = errorCode(cause); }
    // If this save fails, persisted 'sending' remains recoverable by read-only status.
    await save();
  }
  return batch;
}
