import { createReportsApi, type ReportFetch } from '../api/reports.api';
import { buildReport, initialExcerpt, REPORT_CONSENT_VERSION, ReportError } from '../services/report-draft';

const id = '3b241101-e2bb-4255-8caf-4136c566a962';
const base = { clientReportId: id, reason: 'incorrect' as const, excerpt: ' Phòng thi A1 ', note: '', consent: true };

describe('report payload', () => {
  it('sends only the previewed excerpt, reason and optional note/model', () => {
    expect(buildReport({ ...base, model: 'gpt-6.1-sol' })).toEqual({ clientReportId: id, kind: 'ai-answer', reason: 'incorrect',
      excerpt: 'Phòng thi A1', model: 'gpt-6.1-sol', consentVersion: REPORT_CONSENT_VERSION });
    expect(buildReport({ ...base, note: ' sai phòng ' })).toMatchObject({ note: 'sai phòng' });
    expect(buildReport({ ...base, model: '<script>' })).not.toHaveProperty('model');
  });
  it('refuses without consent, reason or excerpt and enforces limits', () => {
    expect(() => buildReport({ ...base, consent: false })).toThrow(expect.objectContaining({ code: 'CONSENT_REQUIRED' }));
    for (const input of [{ ...base, reason: null }, { ...base, excerpt: '   ' }, { ...base, excerpt: 'x'.repeat(4001) }, { ...base, note: 'x'.repeat(501) }])
      expect(() => buildReport(input)).toThrow(expect.objectContaining({ code: 'INVALID' }));
  });
  it('previews at most 4,000 characters of the answer only', () => {
    expect(initialExcerpt('  answer  ')).toBe('answer');
    expect(initialExcerpt('y'.repeat(5000))).toHaveLength(4000);
  });
});

describe('reports api', () => {
  const ok = { receiptId: 'R-ABCDEFGH12', receivedAt: '2026-11-02T00:00:00.000Z', status: 'received', duplicate: false };
  function api(response: { status: number; body?: unknown } | Error, current = () => true, token: string | null = 'access') {
    const fetch = jest.fn<ReturnType<ReportFetch>, Parameters<ReportFetch>>(async () => {
      if (response instanceof Error) throw response;
      return { ok: response.status >= 200 && response.status < 300, status: response.status, json: async () => response.body };
    });
    return { fetch, client: createReportsApi({ baseUrl: 'https://api.lens.example/', token: async () => token, current, fetch, allowHttp: false }) };
  }
  const payload = buildReport(base);
  it('posts JSON with bearer token and returns the receipt', async () => {
    const { fetch, client } = api({ status: 201, body: ok });
    expect(await client.submit(payload)).toEqual({ receiptId: ok.receiptId, receivedAt: ok.receivedAt, duplicate: false });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('https://api.lens.example/v1/reports');
    expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer access', 'Content-Type': 'application/json' } });
    expect(JSON.parse(init.body)).toEqual(payload);
  });
  it('maps failures to user-facing codes and never fakes a receipt', async () => {
    const cases: [Parameters<typeof api>[0], string][] = [[{ status: 401 }, 'SESSION'], [{ status: 429 }, 'RATE_LIMIT'], [{ status: 400 }, 'INVALID'],
      [{ status: 503 }, 'UNAVAILABLE'], [new Error('network'), 'OFFLINE'], [{ status: 201, body: { receiptId: 'forged' } }, 'UNAVAILABLE']];
    for (const [response, code] of cases) await expect(api(response).client.submit(payload)).rejects.toMatchObject({ code });
    await expect(api({ status: 201, body: ok }, () => false).client.submit(payload)).rejects.toBeInstanceOf(ReportError);
    const noToken = api({ status: 201, body: ok }, () => true, null);
    await expect(noToken.client.submit(payload)).rejects.toMatchObject({ code: 'SESSION' });
    expect(noToken.fetch).not.toHaveBeenCalled();
  });
  it('rejects non-HTTPS API origins outside development', () => {
    expect(() => createReportsApi({ baseUrl: 'http://api.lens.example/', token: async () => 't', current: () => true, fetch: jest.fn(), allowHttp: false })).toThrow('INVALID_API_URL');
  });
});
