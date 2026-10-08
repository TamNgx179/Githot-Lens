import { createHttpClient } from '../http-client';
import { createAuthApi } from '../../../features/auth/api/auth.api';
import { AuthFailure } from '../../../features/auth/services/session-manager';

describe('Shared mobile HTTP transport', () => {
  const originalFetch = global.fetch;
  afterEach(() => { global.fetch = originalFetch; jest.useRealTimers(); });
  it('rejects insecure origins and credentials/query/path in the base URL', () => {
    for (const url of ['http://api.example', 'https://user:pass@api.example', 'https://api.example/v1', 'https://api.example/?secret=1']) {
      expect(() => createAuthApi(url)).toThrow();
    }
  });
  it('sends mobile JSON and a per-request bearer without cookies', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ id: 'me' }) });
    global.fetch = fetcher;
    await createAuthApi('https://api.example/').me('access');
    expect(fetcher).toHaveBeenCalledWith('https://api.example/v1/users/me', expect.objectContaining({
      method: 'GET', credentials: 'omit', headers: expect.objectContaining({ Authorization: 'Bearer access', 'X-Lens-Client': 'mobile' }),
    }));
    await createAuthApi('https://api.example').forgotPassword('me@example.com');
    expect(fetcher.mock.calls[1][1].headers.Authorization).toBeUndefined();
  });
  it('preserves AuthFailure for session refresh handling and does not retry', async () => {
    const fetcher = jest.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ code: 'SESSION_REVOKED' }) });
    global.fetch = fetcher;
    const error = await createAuthApi('https://api.example').refresh('refresh').catch(cause => cause);
    expect(error).toBeInstanceOf(AuthFailure);
    expect(error.status).toBe(401);
    expect(error.code).toBe('SESSION_REVOKED');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('maps non-JSON server errors without losing their status', async () => {
    global.fetch = jest.fn().mockResolvedValue({ ok: false, status: 503, json: async () => { throw new Error('HTML response'); } });
    await expect(createAuthApi('https://api.example').forgotPassword('me@example.com')).rejects.toMatchObject({ status: 503, code: 'AUTH_REQUEST_FAILED' });
  });
  it('rejects an external route before sending a token', async () => {
    const fetcher = jest.fn(); global.fetch = fetcher;
    const request = createHttpClient('https://api.example', (status, code) => new AuthFailure(status, code), 'FAILED');
    await expect(request('https://other.example', 'GET', undefined, 'access')).rejects.toThrow('INVALID_API_PATH');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('aborts long requests at 15 seconds', async () => {
    jest.useFakeTimers();
    global.fetch = jest.fn((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('ABORTED')));
    }));
    const pending = createAuthApi('https://api.example').forgotPassword('me@example.com');
    const assertion = expect(pending).rejects.toThrow('ABORTED');
    await jest.advanceTimersByTimeAsync(15000);
    await assertion;
  });
});
