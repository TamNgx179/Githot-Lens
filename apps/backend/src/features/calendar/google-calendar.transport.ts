import { Injectable } from '@nestjs/common';
import { CalendarConfig } from './calendar.config.js';
import { CalendarQuota } from './calendar.quota.js';
import { CalendarFailure, classifyGoogle } from './calendar.policy.js';

export const CALENDAR_SCOPES = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.owned'];
export async function readGoogleJson(response: Response, write = false): Promise<any> {
  if (!response.body) return {};
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) { await reader.cancel(); throw new CalendarFailure('PROVIDER_RESPONSE_LIMIT', 503, 0, write); }
      chunks.push(value);
    }
    if (!size) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString()); }
    catch { throw new CalendarFailure('PROVIDER_INVALID', 503, 0, write); }
  } finally { reader.releaseLock(); }
}
@Injectable()
export class GoogleCalendarTransport {
  constructor(private readonly config: CalendarConfig, private readonly quota: CalendarQuota) {}
  private async failure(status: number, reason: string, retryAfter: string | null, write = false) {
    const failure = classifyGoogle(status, reason, retryAfter, write);
    try { await this.quota.recordObservation('google', failure.code); }
    catch { /* Observability must not replace a provider error or its Retry-After. */ }
    return failure;
  }
  /** Google revocation affects the application grant across clients/scopes. Account deletion only. */
  async revoke(token: string) {
    if (!token) throw new CalendarFailure('PROVIDER_INVALID');
    let response: Response;
    try {
      response = await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }) });
    } catch { throw new CalendarFailure('PROVIDER_TEMPORARY'); }
    const body: any = await readGoogleJson(response);
    // invalid_token cannot prove that every grant/client was revoked; keep an honest attention outcome.
    if (response.status !== 200) {
      if (response.status === 400 && body.error === 'invalid_token') throw new CalendarFailure('PROVIDER_REVOKE_UNCONFIRMED');
      throw await this.failure(response.status, typeof body.error === 'string' ? body.error : '', response.headers.get('Retry-After'));
    }
  }
  async token(userId: string, fields: Record<string, string>) {
    this.config.require(); await this.quota.reserve(userId);
    let response: Response;
    try {
      response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({ ...fields, client_id: this.config.clientId, client_secret: this.config.clientSecret }) });
    } catch { throw new CalendarFailure('PROVIDER_TEMPORARY'); }
    const body: any = await readGoogleJson(response);
    if (!response.ok) {
      if (body.error === 'invalid_grant') throw new CalendarFailure('RECONNECT_REQUIRED', 401);
      throw await this.failure(response.status, body.error || '', response.headers.get('Retry-After'));
    }
    if (!body.access_token) throw new CalendarFailure('PROVIDER_INVALID');
    return body;
  }
  async exchange(userId: string, code: string) {
    const body = await this.token(userId, { code, grant_type: 'authorization_code', redirect_uri: '' });
    if (!CALENDAR_SCOPES.every(scope => String(body.scope || '').split(' ').includes(scope))) throw new CalendarFailure('PERMISSION_REQUIRED', 403);
    if (!body.refresh_token) throw new CalendarFailure('OFFLINE_GRANT_REQUIRED', 403);
    return { accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: Date.now() + Number(body.expires_in || 3600) * 1000 };
  }
  async call(userId: string, accessToken: string, path: string, method = 'GET', body?: object, etag?: string, cost = 1) {
    await this.quota.reserve(userId, cost);
    let response: Response;
    try {
      response = await fetch('https://www.googleapis.com/calendar/v3/' + path, { method, signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json', ...(etag ? { 'If-Match': etag } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}) });
    } catch { throw new CalendarFailure('PROVIDER_TEMPORARY', 503, 0, method !== 'GET'); }
    const result: any = await readGoogleJson(response, method !== 'GET');
    if (!response.ok) throw await this.failure(response.status, result.error?.errors?.[0]?.reason || '', response.headers.get('Retry-After'), method !== 'GET');
    return result;
  }
}
