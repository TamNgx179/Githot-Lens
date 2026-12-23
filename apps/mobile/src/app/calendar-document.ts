import type { SelectedContent } from '../features/documents/types/document.types';
import { parseDate } from '../features/calendar/model/calendar-model';
import type { CalendarDraft } from '../features/calendar/model/calendar-model';

/** Prefill only explicit, unambiguous dates and time ranges from checked pages. */
export function calendarDraftFromText(text: string): CalendarDraft {
  if (text.length > 50_000) return { title: '', date: '', endDate: '', start: '', end: '', allDay: false };
  const matches = [...text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g)];
  const dates = new Set(matches
    .map(([, year, month, day, localDay, localMonth, localYear]) =>
      year ? `${year}-${month}-${day}` : `${localYear}-${localMonth.padStart(2, '0')}-${localDay.padStart(2, '0')}`)
    .filter(date => parseDate(date) && date >= '2026-01-01' && date <= '2100-12-31'));
  const date = dates.size === 1 ? [...dates][0] : '';
  const time = '(\\d{1,2})(?::([0-5]\\d)|h([0-5]\\d)?)\\s*(sáng|sang|chiều|chieu|tối|toi|am|pm)?';
  const ranges = [...text.matchAll(new RegExp(`(?<![\\d:])${time}\\s*(?:[-–—]|đến|den|tới|toi|to)\\s*${time}(?![\\d:])`, 'giu'))];
  const clock = (hour: string, colon: string, minutes: string, meridiem?: string) => {
    const value = Number(hour), period = meridiem?.toLowerCase();
    if (value > 23 || (period && (value < 1 || value > 12))) return '';
    const hours = !period ? value : value % 12 + (['chiều', 'chieu', 'tối', 'toi', 'pm'].includes(period) ? 12 : 0);
    return `${String(hours).padStart(2, '0')}:${colon ?? minutes ?? '00'}`;
  };
  const [, h1, m1, hm1, p1, h2, m2, hm2, p2] = ranges.length === 1 ? ranges[0] : [];
  const start = h1 ? clock(h1, m1, hm1, p1) : '', end = h2 ? clock(h2, m2, hm2, p2) : '';
  const leading = date && ranges.length === 1 && !/[\r\n]/.test(text.trim())
    ? text.slice(0, matches[0].index).trim().replace(/\s+(?:ngày|ngay|on)$/i, '') : '';
  const title = text.match(/^\s*(?:tiêu đề|title|sự kiện|event)\s*:\s*([^\r\n]{1,120})\s*$/im)?.[1].trim()
    ?? (leading.length <= 80 ? leading : '');
  return { title, date, endDate: date, start, end, allDay: false };
}

export type CalendarDocumentOutput = { kind: 'calendar-drafts'; schemaVersion: 1;
  source: { documentId: string; documentVersion: number; contentSha256: string; pages: number[] };
  referenceTime: string; timezone: string; provider: string; model: string; truncated: boolean; issues: string[];
  drafts: { draftId: string; title: string; date: string | null; start: string | null; end: string | null; allDay: boolean;
    endDate: string | null; status: 'ready_for_review' | 'needs_input'; missingFields: string[];
    location?: string | null; warnings?: string[];
    /** Checked by reviewRepeat before use; a malformed rule must not hide the other drafts. */
    recurrence?: unknown;
    sourceRefs: { page: number; quote: string; start: number; end: number }[] }[] };
export function validCalendarDocumentOutput(value: any): value is CalendarDocumentOutput {
  const time = (v: any) => v === null || typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  const date = (v: any) => v === null || typeof v === 'string' && !!parseDate(v);
  return value?.kind === 'calendar-drafts' && value.schemaVersion === 1 && typeof value.source?.documentId === 'string' &&
    Number.isSafeInteger(value.source.documentVersion) && value.source.documentVersion > 0 && /^[a-f0-9]{64}$/.test(value.source.contentSha256) &&
    Array.isArray(value.source.pages) && value.source.pages.length > 0 && value.source.pages.length <= 50 && value.source.pages.every((n: any, i: number, all: number[]) => Number.isSafeInteger(n) && n > (all[i - 1] ?? 0) && n <= 50) &&
    typeof value.provider === 'string' && value.provider.length <= 32 && typeof value.model === 'string' && value.model.length <= 256 &&
    typeof value.timezone === 'string' && Number.isFinite(Date.parse(value.referenceTime)) && typeof value.truncated === 'boolean' &&
    Array.isArray(value.issues) && value.issues.length <= 10 && value.issues.every((s: any) => typeof s === 'string' && s.length <= 120) &&
    Array.isArray(value.drafts) && value.drafts.length <= 5 && value.drafts.every((d: any) =>
      typeof d.draftId === 'string' && d.draftId.length <= 128 && typeof d.title === 'string' && d.title.trim().length > 0 && d.title.length <= 120 &&
      date(d.date) && date(d.endDate) && time(d.start) && time(d.end) && typeof d.allDay === 'boolean' &&
      ['ready_for_review', 'needs_input'].includes(d.status) && Array.isArray(d.missingFields) && d.missingFields.every((s: any) => ['date', 'start', 'end', 'endDate'].includes(s)) &&
      (d.location === undefined || d.location === null || typeof d.location === 'string' && d.location.length <= 200) &&
      (d.warnings === undefined || Array.isArray(d.warnings) && d.warnings.length <= 10 && d.warnings.every((s: any) => typeof s === 'string' && s.length <= 64)) &&
      Array.isArray(d.sourceRefs) && d.sourceRefs.length > 0 && d.sourceRefs.length <= 10 && d.sourceRefs.every((r: any) => value.source.pages.includes(r.page) &&
        typeof r.quote === 'string' && r.quote.length <= 4000 && Number.isInteger(r.start) && r.start >= 0 && Number.isInteger(r.end) && r.end > r.start));
}
export async function calendarDocumentEnvelope(content: SelectedContent, sha256: (s: string) => Promise<string>, provider: { id: string; model: string }) {
  const pages = await Promise.all([...content.pages].sort((a, b) => a.page - b.page).map(async page => ({ page: page.page, text: page.text, sha256: await sha256(page.text) })));
  if (!pages.length || pages.length > 50 || pages.reduce((n, p) => n + p.text.length, 0) > 50_000 ||
    pages.map(p => p.text).join('\n\n') !== content.text || pages.some((p, i) => p.page <= (pages[i - 1]?.page ?? 0))) throw new Error('JOB_INPUT_INVALID');
  return JSON.stringify({ version: 1, documentId: content.documentId, documentVersion: content.version, provider: { id: provider.id, model: provider.model }, pages });
}
export async function assertCalendarDocumentSource(result: CalendarDocumentOutput, content: SelectedContent, sha256: (s: string) => Promise<string>) {
  if (result.source.documentId !== content.documentId || result.source.documentVersion !== content.version ||
    await sha256(await calendarDocumentEnvelope(content, sha256, { id: result.provider, model: result.model })) !== result.source.contentSha256) throw new Error('DOCUMENT_VERSION_CHANGED');
  for (const d of result.drafts) for (const ref of d.sourceRefs) {
    const page = content.pages.find(p => p.page === ref.page);
    if (!page || ref.end > page.text.length || page.text.slice(ref.start, ref.end) !== ref.quote) throw new Error('DOCUMENT_VERSION_CHANGED');
  }
}
