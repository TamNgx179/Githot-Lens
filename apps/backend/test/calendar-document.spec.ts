import { describe, it, expect } from '@jest/globals';
import { createHash } from 'node:crypto';
import { parseCalendarDocumentInput, bindCalendarCandidates, rebindCalendarResult, createCalendarDocumentHandler } from '../src/features/document-jobs/calendar-document.handler.js';
import type { JobExecutionContext } from '../src/features/document-jobs/job-handler.contracts.js';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const text = '📚 Họp dự án lúc 09:00 ngày 24/10/2026.';
const input = { version: 1 as const, documentId: 'doc', documentVersion: 1, provider: { id: 'gemini', model: 'test' }, pages: [{ page: 1, text, sha256: sha(text) }] };
const raw = () => ({ drafts: [{ title: 'Họp dự án', date: '2026-10-24', start: '09:00', end: null, endDate: '2026-10-24', allDay: false,
  sourceRefs: [{ page: 1, start: 0, end: text.length, quote: text }] }], truncated: false });
const reference = '2026-10-23T02:00:00.000Z';
const ctx = (patch: Partial<JobExecutionContext> = {}): JobExecutionContext => ({ version: 1, ownerId: 'owner', jobId: 'job', generation: 1, lease: 'lease',
  deadline: Date.now() + 5000, inputFingerprint: 'a'.repeat(64), signal: new AbortController().signal, assertCurrent: async () => {}, checkpoint: async () => {},
  purpose: 'calendar-draft', referenceTime: reference, timezone: 'Asia/Ho_Chi_Minh', ...patch });
describe('calendar document processor contract', () => {
  it('preserves a bounded JSON failure code instead of losing the extraction failure cause', async () => {
    const handler = createCalendarDocumentHandler({ providerInfo: { id: 'gemini', model: 'test' }, async *stream() {
      yield { type: 'delta' as const, text: 'not JSON: synthetic private provider content' };
      yield { type: 'complete' as const, finishReason: 'stop' as const, model: 'test' };
    } } as any);
    await expect(handler.run(input, ctx())).rejects.toMatchObject({ code: 'CALENDAR_OUTPUT_JSON_INVALID' });
  });
  it('checks exact UTF8 source hashes and rejects reordered/duplicate pages or unknown fields', () => {
    expect(parseCalendarDocumentInput({ text: JSON.stringify(input) })).toEqual(input);
    for (const v of [{ ...input, ownerId: 'other' }, { ...input, pages: [...input.pages, ...input.pages] },
      { ...input, pages: [{ ...input.pages[0], sha256: 'b'.repeat(64) }] }]) expect(() => parseCalendarDocumentInput(v)).toThrow();
  });
  it('keeps missing end time unresolved and validates Unicode exact source offsets', () => {
    const output = bindCalendarCandidates(raw(), input, reference, 'Asia/Ho_Chi_Minh', 'gemini', 'test');
    expect(output.drafts[0]).toMatchObject({ status: 'needs_input', missingFields: ['end'], end: null });
    const shifted = raw(); shifted.drafts[0].sourceRefs[0].start = 1;
    expect(bindCalendarCandidates(shifted, input, reference, 'Asia/Ho_Chi_Minh', 'gemini', 'test')).toEqual(output);
  });
  it('returns honest no-events/coverage and truncation notices without fake drafts', () => {
    expect(bindCalendarCandidates({ drafts: [], truncated: false }, input, reference, 'UTC', 'gemini', 'test')).toMatchObject({ drafts: [], issues: ['NO_EVENTS_FOUND', 'REVIEW_COVERAGE_REQUIRED'] });
    expect(bindCalendarCandidates({ ...raw(), truncated: true }, input, reference, 'UTC', 'gemini', 'test').issues).toContain('NARROW_SELECTION');
    expect(() => bindCalendarCandidates({ drafts: Array(6).fill(raw().drafts[0]), truncated: true }, input, reference, 'UTC', 'gemini', 'test')).toThrow();
  });
  it.each(['2026-02-30', 'tomorrow', '2026-13-01'])('refuses malformed/guessed date %s', date => {
    const value = raw(); value.drafts[0].date = date; expect(() => bindCalendarCandidates(value, input, reference, 'UTC', 'gemini', 'test')).toThrow();
  });
  it('calls exported provider once, rejects legacy purpose, and resumes validated checkpoint without another call', async () => {
    let calls = 0, checkpoint: unknown, reservations = 0;
    const ai = { providerInfo: { id: 'gemini' as const, model: 'test', blocked: false, retryAt: null },
      async *stream(request: any) { calls++; expect(request.ownerId).toBe('owner'); expect(request.consentedProviders).toBeUndefined();
        yield { type: 'delta' as const, text: JSON.stringify(raw()) };
        yield { type: 'complete' as const, finishReason: 'stop' as const, model: 'test' }; } };
    const handler = createCalendarDocumentHandler(ai);
    await expect(handler.run(input, ctx({ purpose: 'extract-text' }))).rejects.toThrow(); expect(calls).toBe(0);
    const result = await handler.run(input, ctx({ checkpoint: async v => { checkpoint = v; }, beforeProvider: async () => { reservations++; } }));
    expect(calls).toBe(1); expect(reservations).toBe(1);
    expect(await handler.run(input, ctx({ generation: 2, resumeCheckpoint: checkpoint }))).toEqual(result); expect(calls).toBe(1);
  });
  it('drops only the draft with an invented quote or wrong page and reports it through truncated', () => {
    const paged = { ...input, pages: [...input.pages, { page: 2, text: 'Trang hai', sha256: sha('Trang hai') }] };
    for (const ref of [{ page: 1, quote: 'Bịa đặt' }, { page: 2, quote: text }, { page: 9, quote: text }, null]) {
      const value: any = raw(); value.drafts.unshift({ ...value.drafts[0], sourceRefs: [value.drafts[0].sourceRefs[0], ref] });
      const output = bindCalendarCandidates(value, paged, reference, 'UTC', 'gemini', 'test');
      expect(output).toMatchObject({ truncated: true, drafts: [{ draftId: 'candidate-1' }] }); expect(output.drafts).toHaveLength(1);
      expect(output.issues).toContain('NARROW_SELECTION');
      expect(rebindCalendarResult(output, paged, reference, 'UTC')).toEqual(output);
    }
  });
  it('binds place, repetition and warnings from the cited text, and rebinding is identical', () => {
    const line = 'Lịch học MOB301 thứ Ba hằng tuần 13:30–16:30 tại phòng B2-305 từ 10/11 đến 15/12. '.normalize('NFD') + 'Họp\u00a0lớp 20/11 lúc 9h.';
    const source = { ...input, pages: [{ page: 1, text: line, sha256: sha(line) }] };
    const value = { drafts: [{ title: 'Học MOB301 tại phòng B2-305', date: '2026-11-10', start: '13:30', end: '16:30', endDate: '2026-12-15', allDay: false, location: null,
      recurrence: { frequency: 'weekly', interval: 1, weekdays: [2], until: '2026-12-15' }, sourceRefs: [{ page: 1, quote: 'Lịch học MOB301 thứ Ba hằng tuần 13:30–16:30 tại phòng B2-305 từ 10/11 đến 15/12.' }] },
    { title: 'Họp lớp', date: '2026-11-21', start: '10:00', end: null, endDate: null, allDay: false, location: 'Phòng 101', recurrence: { frequency: 'daily', interval: 1 }, sourceRefs: [{ page: 1, quote: 'Họp lớp 20/11 lúc 9h.' }] }], truncated: false };
    const output = bindCalendarCandidates(value, source, reference, 'Asia/Ho_Chi_Minh', 'gemini', 'test');
    expect(output.drafts[0]).toMatchObject({ title: 'Học MOB301', location: 'phòng B2-305', endDate: '2026-11-10', recurrence: { frequency: 'weekly', interval: 1, weekdays: [2], until: '2026-12-15' } });
    expect(output.drafts[0]).not.toHaveProperty('warnings');
    expect(output.drafts[1]).toMatchObject({ warnings: ['DATE_NOT_IN_SOURCE', 'TIME_NOT_IN_SOURCE'], missingFields: ['end', 'endDate'] });
    expect(output.drafts[1]).not.toHaveProperty('location'); expect(output.drafts[1]).not.toHaveProperty('recurrence');
    for (const draft of output.drafts) for (const ref of draft.sourceRefs) expect(line.slice(ref.start, ref.end)).toBe(ref.quote);
    expect(JSON.stringify(rebindCalendarResult(output, source, reference, 'Asia/Ho_Chi_Minh'))).toBe(JSON.stringify(output));
  });
  it('upgrades a validated checkpoint written before the new fields existed', async () => {
    const line = 'Họp 24/10/2026 09:00 hằng tuần', source = { ...input, pages: [{ page: 1, text: line, sha256: sha(line) }] };
    const value = raw(); value.drafts[0].sourceRefs = [{ page: 1, start: 0, end: line.length, quote: line }];
    const current = bindCalendarCandidates(value, source, reference, 'Asia/Ho_Chi_Minh', 'gemini', 'test'), old = structuredClone(current); delete old.drafts[0].warnings;
    const handler = createCalendarDocumentHandler({ providerInfo: { id: 'gemini', model: 'test' }, async *stream() { throw new Error('must not call'); } } as any);
    const resumed = await handler.run(source, ctx({ resumeCheckpoint: { version: 1, phase: 'validated_result', inputFingerprint: 'a'.repeat(64), result: old } }));
    expect(resumed).toEqual(current); expect(resumed.drafts[0].warnings).toEqual(['RECURRENCE_NEEDS_REVIEW']);
  });
  it('never treats safety, tool calls or partial stream as successful extraction', async () => {
    for (const event of [{ type: 'complete', finishReason: 'safety', model: 'test' }, { type: 'tool_call', callId: 'x', name: 'delete', arguments: {} }, { type: 'delta', text: '{}' }]) {
      const handler = createCalendarDocumentHandler({ providerInfo: { id: 'gemini', model: 'test' }, async *stream() { yield event as any; } } as any);
      await expect(handler.run(input, ctx())).rejects.toThrow();
    }
  });
  it('refuses a provider/model changed since exact-content consent before reserving or sending a call', async () => {
    let calls = 0;
    const handler = createCalendarDocumentHandler({ providerInfo: { id: 'codex', model: 'changed' }, async *stream() { calls++; } } as any);
    await expect(handler.run(input, ctx())).rejects.toThrow('PROVIDER_CONSENT_CHANGED'); expect(calls).toBe(0);
  });
  it('distinguishes invalid schema, exact-source mismatch and broken streams without accepting any of them', async () => {
    expect(() => bindCalendarCandidates({ drafts: [], truncated: 'false' }, input, reference, 'UTC', 'gemini', 'test'))
      .toThrow('CALENDAR_OUTPUT_SCHEMA_INVALID');
    const wrong = raw(); wrong.drafts[0].sourceRefs[0].quote = 'Họp dự án lúc 10:00';
    expect(() => bindCalendarCandidates(wrong, input, reference, 'UTC', 'gemini', 'test')).toThrow('CALENDAR_SOURCE_REF_INVALID');
    const handler = createCalendarDocumentHandler({ providerInfo: { id: 'gemini', model: 'test' }, async *stream() {
      yield { type: 'delta', text: '{}' };
    } } as any);
    await expect(handler.run(input, ctx())).rejects.toMatchObject({ code: 'CALENDAR_STREAM_INVALID' });
  });
});
