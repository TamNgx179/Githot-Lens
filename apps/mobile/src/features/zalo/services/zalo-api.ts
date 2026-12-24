import { AuthFailure } from '../../auth/services/session-manager';
import { calendarDraftInput, CALENDAR_DRAFT_TOOL } from '../../chat/services/tool-proposal-review';
import { parseCalendarDraftRequest, type CalendarDraft, type CalendarEditorRequest } from '../../calendar/contracts';
import { validCalendarDate } from '../../calendar/model/calendar-options';
import { knownWarnings, type DraftReviewNotes } from '../../calendar/model/draft-review';
import { createHttpClient } from '../../../shared/api/http-client';

export type ZaloStatus = { available: boolean; botUrl: string | null; link: { displayName: string | null } | null; pendingDrafts: number; /** The bot cannot answer this month; schedules still arrive as drafts. */ repliesPaused?: true };
export type ZaloDraft = { id: string; expiresAt: number; draft: CalendarDraft; notes?: DraftReviewNotes; sharedBy?: string; /** The person already said OK in Zalo; only this phone can save it. */ approved?: true };
const unavailable: ZaloStatus = { available: false, botUrl: null, link: null, pendingDrafts: 0 };
const invalid = (): never => { throw new AuthFailure(502, 'ZALO_RESPONSE_INVALID'); };
const object = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
const plain = (value: unknown, limit: number) => typeof value === 'string' ? value.replace(/[\s\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, limit) : '';

export function secureBotUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 500) return null;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? value : null; } catch { return null; }
}
/** Android gives zalo.me links to the browser. This is the address Zalo's own web page uses to open its app. */
export function zaloAppUrl(botUrl: string): string | null {
  const id = /^https:\/\/zalo\.me\/(\d{1,30})\/?(?:\?[^#]*)?$/.exec(botUrl)?.[1];
  return id ? `zalo://zaloapp.com/qr/link/${id}` : null;
}
/** Opens the bot in the Zalo app; without the app, its web page offers to install it. */
export async function openZaloBot(botUrl: string, open: (url: string) => Promise<unknown>): Promise<void> {
  const app = zaloAppUrl(botUrl);
  if (app) try { await open(app); return; } catch { /* Zalo is not installed. */ }
  await open(botUrl);
}
export function parseStatus(value: unknown): ZaloStatus {
  if (!object(value) || typeof value.available !== 'boolean') return invalid();
  if (!value.available) return unavailable;
  return { available: true, botUrl: secureBotUrl(value.botUrl), link: object(value.link) ? { displayName: plain(value.link.displayName, 80) || null } : null,
    pendingDrafts: Number.isInteger(value.pendingDrafts) && value.pendingDrafts > 0 ? Math.min(value.pendingDrafts, 50) : 0, ...(value.repliesPaused === true ? { repliesPaused: true as const } : {}) };
}
const PLACEHOLDER = '00000000-0000-4000-8000-000000000000';
/** One malformed item is skipped; it must not hide the others. */
export function parseDrafts(value: unknown, now = Date.now()): ZaloDraft[] {
  if (!object(value) || !Array.isArray(value.items)) return invalid();
  const seen = new Set<string>();
  return value.items.slice(0, 50).flatMap((item: unknown): ZaloDraft[] => {
    if (!object(item) || typeof item.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(item.id) || seen.has(item.id) || !object(item.draft)) return [];
    const expiresAt = Date.parse(item.expiresAt), title = plain(item.draft.title, 120), date = item.draft.date;
    if (!(expiresAt > now) || !title || !validCalendarDate(date) || date < '2026-01-01' || date > '2100-12-31') return [];
    const time = (input: unknown) => typeof input === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input) ? input : undefined;
    const endDate = validCalendarDate(item.draft.endDate) && item.draft.endDate >= date ? item.draft.endDate : date;
    const input = calendarDraftInput({ callId: item.id, name: CALENDAR_DRAFT_TOOL, arguments: { title, date, endDate, start: time(item.draft.start), end: time(item.draft.end),
      allDay: item.draft.allDay, location: item.draft.location, recurrence: item.draft.recurrence, recurrenceNeedsReview: item.draft.recurrenceNeedsReview } }, PLACEHOLDER) as { draft: CalendarDraft; review?: DraftReviewNotes };
    const { draft, review } = input, warnings = [...new Set([...knownWarnings(item.warnings), ...(review?.warnings ?? [])])];
    seen.add(item.id);
    const sharedBy = plain(item.sharedBy, 80);
    return [{ id: item.id, expiresAt, draft, ...(sharedBy ? { sharedBy } : {}), ...(item.approved === true && !sharedBy ? { approved: true as const } : {}), ...(warnings.length ? { notes: { ...review, warnings,
      extracted: { date: draft.date, endDate: draft.endDate ?? draft.date, start: draft.start, end: draft.end } } } : {}) }];
  });
}
/** Complete drafts use the strict v2 request. Drafts still missing a time open the same form for completion. */
export function zaloReview(item: ZaloDraft, requestId: string): CalendarEditorRequest {
  const review = item.notes ? { review: item.notes } : {};
  try { return Object.freeze({ ...parseCalendarDraftRequest({ version: 2, requestId, draft: item.draft, ...review }), requiresConfirmation: true as const }); }
  catch { return { source: 'document', requestId, draft: { ...item.draft }, ...review }; }
}
export function createZaloApi(baseUrl: string) {
  const call = createHttpClient(baseUrl, (status, code) => new AuthFailure(status, code), 'ZALO_UNAVAILABLE');
  return {
    status: async (token: string) => {
      try { return parseStatus(await call<unknown>('zalo-bot/status', 'GET', undefined, token)); }
      catch (error) { if (error instanceof AuthFailure && error.status === 404) return unavailable; throw error; }
    },
    /** The Zalo name behind a one-time link; null when Zalo sent none. */
    previewLink: async (token: string, ticket: string) => { const value = await call<unknown>('zalo-bot/link/preview', 'POST', { ticket }, token); return object(value) ? plain(value.displayName, 80) || null : invalid(); },
    link: (token: string, ticket: string) => call<void>('zalo-bot/link', 'POST', { ticket, consent: true, disclosureVersion: 2 }, token),
    unlink: (token: string) => call<void>('zalo-bot/link', 'DELETE', undefined, token),
    drafts: async (token: string) => parseDrafts(await call<unknown>('zalo-bot/drafts', 'GET', undefined, token)),
    removeDraft: (token: string, id: string) => call<void>('zalo-bot/drafts/' + id, 'DELETE', undefined, token),
  };
}
