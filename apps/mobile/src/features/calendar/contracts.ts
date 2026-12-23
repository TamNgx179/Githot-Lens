import { validateDraft, type CalendarDraft } from './model/calendar-model';
import { normalizeRepeat } from './model/calendar-options';
import { parseReviewNotes, type DraftReviewNotes } from './model/draft-review';

export type { CalendarDraft } from './model/calendar-model';
export const CALENDAR_CONTRACT_VERSION = 1 as const;
export type CalendarDraftRequest = Readonly<{ version: 1 | 2; requestId: string; draft: CalendarDraft; destination?: 'google' | 'device'; review?: DraftReviewNotes }>;
export type CalendarDraftReview = Readonly<CalendarDraftRequest & { requiresConfirmation: true }>;
// Local UI handoff after checking the document source. Fields may still need input.
export type CalendarEditorRequest = CalendarDraftReview | Readonly<{
  source: 'document'; requestId: string; draft: CalendarDraft; review?: DraftReviewNotes;
}>;
export interface CalendarAction {
  readonly mode: 'interactive' | 'fixture';
  openDraft(input: unknown): Promise<{ state: 'review-required'; requestId: string }>;
}
export class CalendarContractError extends Error {
  constructor(readonly code: 'CALENDAR_DRAFT_INVALID' | 'CALENDAR_SESSION_CHANGED' | 'CALENDAR_REVIEW_UNAVAILABLE') { super(code); }
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)) && Object.keys(value).every(key => keys.includes(key)));
}
export function parseCalendarDraftRequest(input: unknown): CalendarDraftRequest {
  if (!record(input, ['version', 'requestId', 'draft', 'destination', 'review']) || ![1, 2].includes(input.version as number) || typeof input.requestId !== 'string' || !uuid.test(input.requestId) ||
    ('review' in input && input.version !== 2) || ('destination' in input && (input.version !== 2 || (input.destination !== 'google' && input.destination !== 'device'))) ||
    !record(input.draft, input.version === 1 ? ['title', 'date', 'start', 'end'] : ['title', 'date', 'start', 'end', 'endDate', 'allDay', 'recurrence', 'colorKey', 'location']) || !['title', 'date', 'start', 'end'].every(key => typeof (input.draft as Record<string, unknown>)[key] === 'string'))
    throw new CalendarContractError('CALENDAR_DRAFT_INVALID');
  const value = input.draft as CalendarDraft;
  if (value.location !== undefined && typeof value.location !== 'string') throw new CalendarContractError('CALENDAR_DRAFT_INVALID');
  if (input.version === 2 && (typeof value.allDay !== 'boolean' || typeof value.endDate !== 'string')) throw new CalendarContractError('CALENDAR_DRAFT_INVALID');
  let repeat;
  try { repeat = normalizeRepeat(value.recurrence, value.date); } catch { throw new CalendarContractError('CALENDAR_DRAFT_INVALID'); }
  if (repeat?.weekdays) Object.freeze(repeat.weekdays);
  if (repeat) Object.freeze(repeat);
  const draft: CalendarDraft = { title: value.title.trim(), date: value.date, start: value.start, end: value.end,
    ...(input.version === 2 ? { ...(value.allDay !== undefined ? { allDay: value.allDay } : {}), ...(value.endDate !== undefined ? { endDate: value.endDate } : {}),
      ...(value.recurrence !== undefined ? { recurrence: repeat } : {}), ...(value.colorKey !== undefined ? { colorKey: value.colorKey } : {}),
      ...(value.location?.trim() ? { location: value.location.trim() } : {}) } : {}) };
  if (Object.keys(validateDraft(draft)).length) throw new CalendarContractError('CALENDAR_DRAFT_INVALID');
  const destination = input.destination, review = parseReviewNotes(input.review);
  return Object.freeze({ version: input.version as 1 | 2, requestId: input.requestId, draft: Object.freeze(draft),
    ...(destination === 'google' || destination === 'device' ? { destination } : {}), ...(review ? { review } : {}) });
}
/** Session key is supplied by the authenticated host, never by chat/model output.
 * The callback opens a review UI only. It MUST NOT call the provider write adapter. */
export function createCalendarAction(host: {
  currentSession(): string | null;
  openReview(review: CalendarDraftReview): void | Promise<void>;
}): CalendarAction {
  return {
    mode: 'interactive',
    async openDraft(input) {
      const request = parseCalendarDraftRequest(input), session = host.currentSession();
      if (!session) throw new CalendarContractError('CALENDAR_SESSION_CHANGED');
      await host.openReview(Object.freeze({ ...request, requiresConfirmation: true }));
      if (session !== host.currentSession()) throw new CalendarContractError('CALENDAR_SESSION_CHANGED');
      return { state: 'review-required', requestId: request.requestId };
    },
  };
}

export const unavailableCalendarAction: CalendarAction = Object.freeze({
  mode: 'interactive', async openDraft(_input: unknown): Promise<never> { throw new CalendarContractError('CALENDAR_REVIEW_UNAVAILABLE'); },
});
