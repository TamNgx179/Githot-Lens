/** Mirrors backend CreateReportDto (POST /v1/reports). Keep in sync with apps/backend/src/features/reports. */
export const REPORT_REASONS = ['incorrect', 'harmful', 'privacy', 'other'] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REPORT_CONSENT_VERSION = 'report-v1';
export const REPORT_LIMITS = { excerptChars: 4000, noteChars: 500 } as const;

export type ReportPayload = {
  clientReportId: string; kind: 'ai-answer'; reason: ReportReason; excerpt: string; note?: string; model?: string; consentVersion: string;
};
export type ReportReceipt = { receiptId: string; receivedAt: string; duplicate: boolean };
export type ReportErrorCode = 'CONSENT_REQUIRED' | 'INVALID' | 'OFFLINE' | 'SESSION' | 'RATE_LIMIT' | 'UNAVAILABLE';
export class ReportError extends Error {
  constructor(readonly code: ReportErrorCode) { super(code); }
}

const MODEL = /^[A-Za-z0-9 ._:/-]{1,120}$/;
/** Initial excerpt shown for preview: only this answer, never the prompt or earlier turns (BR-25). */
export const initialExcerpt = (answer: string) => answer.trim().slice(0, REPORT_LIMITS.excerptChars);

/**
 * Builds exactly what will be sent. The user previews and may shorten the excerpt (e.g. remove
 * personal data); nothing is sent without the explicit consent checkbox.
 */
export function buildReport(input: { clientReportId: string; reason: ReportReason | null; excerpt: string; note: string; model?: string; consent: boolean }): ReportPayload {
  if (!input.consent) throw new ReportError('CONSENT_REQUIRED');
  const excerpt = input.excerpt.trim(), note = input.note.trim();
  if (!input.reason || !REPORT_REASONS.includes(input.reason) || !excerpt || excerpt.length > REPORT_LIMITS.excerptChars || note.length > REPORT_LIMITS.noteChars) throw new ReportError('INVALID');
  return { clientReportId: input.clientReportId, kind: 'ai-answer', reason: input.reason, excerpt, ...(note ? { note } : {}),
    ...(input.model && MODEL.test(input.model) ? { model: input.model } : {}), consentVersion: REPORT_CONSENT_VERSION };
}
