import { nextRepeatDate, normalizeRepeat, validCalendarDate, type RepeatRule } from './calendar-options';

export const DRAFT_WARNINGS = ['DATE_NOT_IN_SOURCE', 'TIME_NOT_IN_SOURCE', 'RECURRENCE_NO_END', 'RECURRENCE_NEEDS_REVIEW'] as const;
export type DraftWarning = typeof DRAFT_WARNINGS[number];
/** Shown beside a proposed draft. Kept outside CalendarDraft so it can never reach a calendar write. */
export type DraftReviewNotes = Readonly<{
  warnings: readonly DraftWarning[];
  quote?: string;
  extracted?: Readonly<{ date: string; endDate: string; start: string; end: string }>;
  /** Valid rule that does not fit the proposed start date. Applied only when the user asks. */
  proposedRepeat?: RepeatRule;
}>;

export const LOCATION_LIMIT = 200;
/** Unknown codes come from newer servers and are ignored. */
export function knownWarnings(value: unknown): DraftWarning[] {
  return Array.isArray(value) ? DRAFT_WARNINGS.filter(code => value.includes(code)) : [];
}
export function proposedLocation(value: unknown): string {
  return typeof value === 'string' ? value.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, LOCATION_LIMIT).trim() : '';
}
/** Undefined means "not touched", so an existing location is never rewritten or shortened. */
export function changedLocation(value: string, original = ''): string | undefined {
  return value === original ? undefined : value;
}
/** A proposed rule either validates for the start date, or is held for review and never applied silently. */
export function reviewRepeat(value: unknown, date: string, needsReview = false): Pick<DraftReviewNotes, 'proposedRepeat' | 'warnings'> & { recurrence?: RepeatRule } {
  if (needsReview) return { warnings: ['RECURRENCE_NEEDS_REVIEW'] };
  if (value === undefined || value === null) return { warnings: [] };
  try { return { recurrence: normalizeRepeat(value, date)!, warnings: [] }; } catch { /* Try the same rule on its first matching date. */ }
  const aligned = nextRepeatDate(value as RepeatRule, validCalendarDate(date) ? date : '2026-01-01');
  return { warnings: ['RECURRENCE_NEEDS_REVIEW'], ...(aligned ? { proposedRepeat: normalizeRepeat(value, aligned)! } : {}) };
}
export function parseReviewNotes(value: unknown): DraftReviewNotes | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const input = value as Record<string, any>, text = (item: unknown) => typeof item === 'string' ? item.slice(0, 10) : '';
  const proposedRepeat = input.proposedRepeat ? reviewRepeat(input.proposedRepeat, '').proposedRepeat : undefined;
  return Object.freeze({ warnings: knownWarnings(input.warnings),
    ...(typeof input.quote === 'string' && input.quote ? { quote: input.quote.slice(0, 4000) } : {}),
    ...(input.extracted && typeof input.extracted === 'object' ? { extracted: { date: text(input.extracted.date), endDate: text(input.extracted.endDate), start: text(input.extracted.start), end: text(input.extracted.end) } } : {}),
    ...(proposedRepeat ? { proposedRepeat } : {}) });
}
export function withRepeatEnd(rule: RepeatRule, until?: string): RepeatRule {
  const { until: _until, count: _count, ...rest } = rule;
  return until ? { ...rest, until } : rest;
}
