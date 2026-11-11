import { calendarDocumentEnvelope, assertCalendarDocumentSource, validCalendarDocumentOutput, calendarDraftFromText } from '../calendar-document';
import { createHash } from 'node:crypto';
const sha = async (s: string) => createHash('sha256').update(s).digest('hex');
it('prefills explicit document dates and times and leaves ambiguous dates for review', () => {
  expect(calendarDraftFromText('Demo lens 20/11/2026 7h sang toi 7h toi')).toMatchObject({
    title: 'Demo lens', date: '2026-11-20', endDate: '2026-11-20', start: '07:00', end: '19:00',
  });
  expect(calendarDraftFromText('20/11/2026 or 21/11/2026')).toMatchObject({ date: '', endDate: '', start: '', end: '' });
});
it('binds selected pages and version to exact hash and rejects stale/forged sources', async () => {
  const content = { documentId: 'doc', version: 1, text: '📚 Họp', pages: [{ page: 1, text: '📚 Họp' }] } as any;
  const output: any = { kind: 'calendar-drafts', schemaVersion: 1, source: { documentId: 'doc', documentVersion: 1, pages: [1], contentSha256: await sha(await calendarDocumentEnvelope(content, sha, { id: 'gemini', model: 'test' })) },
    referenceTime: '2026-10-23T00:00:00Z', timezone: 'UTC', provider: 'gemini', model: 'test', truncated: false, issues: [],
    drafts: [{ draftId: 'one', title: 'Họp', date: null, endDate: null, start: null, end: null, allDay: false, status: 'needs_input', missingFields: ['date', 'start', 'end', 'endDate'], sourceRefs: [{ page: 1, quote: '📚 Họp', start: 0, end: 6 }] }] };
  expect(validCalendarDocumentOutput(output)).toBe(true); await assertCalendarDocumentSource(output, content, sha);
  await expect(assertCalendarDocumentSource(output, { ...content, version: 2 }, sha)).rejects.toThrow();
  output.drafts[0].sourceRefs[0].start = 1; await expect(assertCalendarDocumentSource(output, content, sha)).rejects.toThrow();
});
it('rejects unbounded or executable-looking result schema rather than trusting kind alone', () => {
  expect(validCalendarDocumentOutput({ kind: 'calendar-drafts', drafts: Array(100).fill({}) })).toBe(false);
});
