import type { SelectedContent } from '../features/documents/types/document.types';
import { parseDate } from '../features/calendar/model/calendar-model';

export type CalendarDocumentOutput = { kind: 'calendar-drafts'; schemaVersion: 1;
  source: { documentId: string; documentVersion: number; contentSha256: string; pages: number[] };
  referenceTime: string; timezone: string; provider: string; model: string; truncated: boolean; issues: string[];
  drafts: { draftId: string; title: string; date: string | null; start: string | null; end: string | null; allDay: boolean;
    endDate: string | null; status: 'ready_for_review' | 'needs_input'; missingFields: string[];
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
