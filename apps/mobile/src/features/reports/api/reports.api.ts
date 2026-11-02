import { ReportError, type ReportPayload, type ReportReceipt } from '../services/report-draft';

export type ReportFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) =>
  Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
export type ReportsApi = { submit(payload: ReportPayload): Promise<ReportReceipt> };

/** POST /v1/reports with the session's bearer token. No queueing: the user retries with the same clientReportId. */
export function createReportsApi(options: { baseUrl: string; token(): Promise<string | null>; current(): boolean; fetch: ReportFetch; allowHttp: boolean }): ReportsApi {
  const url = new URL(options.baseUrl);
  if ((url.protocol !== 'https:' && !(options.allowHttp && url.protocol === 'http:')) || url.pathname !== '/' || url.username || url.password || url.search || url.hash) throw new Error('INVALID_API_URL');
  const endpoint = options.baseUrl.replace(/\/$/, '') + '/v1/reports';
  return {
    async submit(payload) {
      if (!options.current()) throw new ReportError('SESSION');
      const token = await options.token();
      if (!token || !options.current()) throw new ReportError('SESSION');
      const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 15_000);
      let response: Awaited<ReturnType<ReportFetch>>;
      try {
        response = await options.fetch(endpoint, { method: 'POST', signal: controller.signal, body: JSON.stringify(payload),
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } });
      } catch { throw new ReportError('OFFLINE'); }
      finally { clearTimeout(timer); }
      if (!options.current()) throw new ReportError('SESSION');
      if (response.status === 401) throw new ReportError('SESSION');
      if (response.status === 429) throw new ReportError('RATE_LIMIT');
      if (response.status === 400) throw new ReportError('INVALID');
      if (!response.ok) throw new ReportError('UNAVAILABLE');
      const body = await response.json().catch(() => null) as Partial<ReportReceipt> | null;
      if (!body || typeof body.receiptId !== 'string' || !/^R-[0-9A-Z]{10}$/.test(body.receiptId) || typeof body.receivedAt !== 'string') throw new ReportError('UNAVAILABLE');
      return { receiptId: body.receiptId, receivedAt: body.receivedAt, duplicate: body.duplicate === true };
    },
  };
}
