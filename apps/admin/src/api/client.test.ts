import { describe, expect, it, vi } from 'vitest';
import { AdminClient, ApiError, errorMessage, type Fetch } from './client';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function fake(...responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch: Fetch = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request ' + url);
    if (next instanceof Error) throw next;
    return next;
  });
  return { calls, client: new AdminClient(fetch) };
}
const headers = (init: RequestInit) => init.headers as Record<string, string>;

describe('AdminClient', () => {
  it('logs in as a web client, keeps the access token in memory and sends it as bearer', async () => {
    const { calls, client } = fake(json(201, { accessToken: 'access-1', user: {} }), json(200, { roles: ['viewer'] }));
    await client.login('ops@example.invalid', 'secret');
    expect(calls[0]).toMatchObject({ url: '/v1/auth/login', init: { method: 'POST', credentials: 'same-origin' } });
    expect(headers(calls[0].init)).toMatchObject({ 'X-Lens-Client': 'web', 'Content-Type': 'application/json' });
    expect(headers(calls[0].init).Authorization).toBeUndefined();
    expect(JSON.parse(String(calls[0].init.body))).not.toHaveProperty('refreshToken');
    await client.get('/v1/admin/me');
    expect(headers(calls[1].init).Authorization).toBe('Bearer access-1');
  });
  it('refreshes once from the cookie on 401 and retries the original request', async () => {
    const { calls, client } = fake(json(201, { accessToken: 'old' }), json(401, { code: 'SESSION_INVALID' }), json(201, { accessToken: 'new' }), json(200, { items: [] }));
    await client.login('a@example.invalid', 'p');
    expect(await client.get('/v1/admin/flags')).toEqual({ items: [] });
    expect(calls[2].url).toBe('/v1/auth/refresh');
    expect(headers(calls[3].init).Authorization).toBe('Bearer new');
  });
  it('signs out when refresh fails instead of looping', async () => {
    const { calls, client } = fake(json(201, { accessToken: 'old' }), json(401, { code: 'SESSION_INVALID' }), json(401, { code: 'SESSION_INVALID' }));
    await client.login('a@example.invalid', 'p');
    await expect(client.get('/v1/admin/flags')).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(3); expect(client.signedIn).toBe(false);
  });
  it('without a session it tries the refresh cookie first, then reports 401', async () => {
    const { calls, client } = fake(json(401, { code: 'SESSION_INVALID' }));
    await expect(client.get('/v1/admin/status')).rejects.toMatchObject({ status: 401, code: 'SESSION_INVALID' });
    expect(calls.map(call => call.url)).toEqual(['/v1/auth/refresh']);
  });
  it('maps server codes and network failures without echoing internals', async () => {
    const { client } = fake(json(201, { accessToken: 'a' }), json(409, { code: 'FLAG_REVISION_CONFLICT', revision: 3 }), new Error('offline'));
    await client.login('a@example.invalid', 'p');
    const conflict = await client.patch('/v1/admin/flags/chat', {}).catch((error: unknown) => error) as ApiError;
    expect(conflict).toBeInstanceOf(ApiError); expect(conflict.body).toMatchObject({ revision: 3 });
    expect(errorMessage(conflict)).toContain('người khác');
    const network = await client.get('/v1/admin/me').catch(error => error);
    expect(network).toMatchObject({ code: 'NETWORK' });
    expect(errorMessage(new Error('stack trace'))).toBe('Đã có lỗi. Hãy thử lại.');
  });
  it('loads the dashboard and writes directly after password login without MFA calls', async () => {
    const { calls, client } = fake(json(201, { accessToken: 'a' }), json(200, { roles: ['operator'], canWrite: true }), json(200, { ok: true }));
    await client.login('ops@example.invalid', 'secret');
    expect(await client.get('/v1/admin/me')).toEqual({ roles: ['operator'], canWrite: true });
    expect(await client.patch('/v1/admin/flags/chat', { enabled: false })).toEqual({ ok: true });
    expect(calls.map(call => call.url)).toEqual(['/v1/auth/login', '/v1/admin/me', '/v1/admin/flags/chat']);
  });
  it('surfaces stale-server MFA and role errors without a prompt or duplicate request', async () => {
    const { calls, client } = fake(json(201, { accessToken: 'a' }), json(403, { code: 'MFA_REQUIRED' }), json(403, { code: 'MFA_STEP_UP_REQUIRED' }), json(403, { code: 'ROLE_FORBIDDEN' }));
    await client.login('ops@example.invalid', 'secret');
    expect(await client.get('/v1/admin/status').catch(error => error)).toMatchObject({ code: 'MFA_REQUIRED' });
    expect(await client.post('/v1/admin/ai/providers/codex/resume', {}).catch(error => error)).toMatchObject({ code: 'MFA_STEP_UP_REQUIRED' });
    expect(await client.get('/v1/admin/status').catch(error => error)).toMatchObject({ code: 'ROLE_FORBIDDEN' });
    expect(calls).toHaveLength(4);
    expect(errorMessage(new ApiError(429, 'MFA_LOCKED'))).toMatch(/15 phút/);
  });
  it('clears the local session on logout even when the server is offline', async () => {
    const { client } = fake(json(201, { accessToken: 'a' }), new Error('offline'));
    await client.login('ops@example.invalid', 'secret');
    await client.logout();
    expect(client.signedIn).toBe(false);
  });
  it('notifies the shell on an expired session without retrying indefinitely', async () => {
    const { client, calls } = fake(json(201, { accessToken: 'a' }), json(401, {}), json(401, {}));
    const expired = vi.fn(); client.onSessionExpired = expired;
    await client.login('qa@example.invalid', 'synthetic');
    await expect(client.get('/v1/admin/status')).rejects.toMatchObject({ status: 401 });
    expect(expired).toHaveBeenCalledTimes(1); expect(calls).toHaveLength(3);
  });
});
