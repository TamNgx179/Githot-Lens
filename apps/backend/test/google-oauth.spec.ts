import 'reflect-metadata';
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import { OAuth2Client, LoginTicket } from 'google-auth-library';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { GoogleOAuthService } from '../src/features/oauth/services/google-oauth.service.js';
import { randomBytes, createHash } from 'node:crypto';
describe('Google adapter — external SDK boundary', () => {
  afterEach(() => jest.restoreAllMocks());
  const config = () => Object.assign(new Configuration(), { googleAudiences: ['synthetic-client-id'] });
  it('chưa audience cấu hình thì fail closed 503', async () => {
    const service = new GoogleOAuthService(Object.assign(new Configuration(), { googleAudiences: [] }));
    await expect(service.verifyIdentity('synthetic')).rejects.toMatchObject({ status: 503 });
  });
  it('gọi SDK với audience allowlist và chỉ nhận verified email/sub', async () => {
    const spy = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue(new LoginTicket('', {
      iss: 'https://accounts.google.com', aud: 'synthetic-client-id', sub: 'synthetic-sub', iat: 1, exp: 2, email: 'User@Example.com', email_verified: true,
    }));
    expect(await new GoogleOAuthService(config()).verifyIdentity('synthetic')).toEqual({ subject: 'synthetic-sub', email: 'user@example.com' });
    expect(spy).toHaveBeenCalledWith({ idToken: 'synthetic', audience: ['synthetic-client-id'] });
  });
  it('verified email thiếu/sai hoặc SDK từ chối signature đều trả 401', async () => {
    const spy = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue(new LoginTicket('', {
      iss: 'https://accounts.google.com', aud: 'synthetic-client-id', sub: 'synthetic-sub', iat: 1, exp: 2, email: 'sample@example.com', email_verified: false,
    }));
    const service = new GoogleOAuthService(config());
    await expect(service.verifyIdentity('synthetic')).rejects.toMatchObject({ status: 401 });
    spy.mockRejectedValueOnce(new Error('signature invalid'));
    await expect(service.verifyIdentity('synthetic')).rejects.toMatchObject({ status: 401 });
  });
  it('lỗi network không giả token sai hoặc success; trả 503', async () => {
    jest.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockRejectedValue(Object.assign(new Error('network'), { code: 'ECONNRESET' }));
    await expect(new GoogleOAuthService(config()).verifyIdentity('synthetic')).rejects.toMatchObject({ status: 503 });
  });
  it('native nonce phải khớp challenge BE; token thiếu/sai nonce bị từ chối', async () => {
    const spy = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken');
    const payload = { iss: 'https://accounts.google.com', aud: 'synthetic-client-id', sub: 'native-sub', iat: 1, exp: 2, email: 'User@Example.com', email_verified: true };
    const service = new GoogleOAuthService(config());
    spy.mockResolvedValue(new LoginTicket('', payload));
    await expect(service.verifyIdentity('synthetic', 'expected')).rejects.toMatchObject({ status: 401 });
    spy.mockResolvedValue(new LoginTicket('', { ...payload, nonce: 'wrong' } as any));
    await expect(service.verifyIdentity('synthetic', 'expected')).rejects.toMatchObject({ status: 401 });
    spy.mockResolvedValue(new LoginTicket('', { ...payload, nonce: 'expected' } as any));
    await expect(service.verifyIdentity('synthetic', 'expected')).resolves.toEqual({ subject: 'native-sub', email: 'user@example.com' });
  });
  const browserConfig = () => Object.assign(config(), { googleClientId: 'synthetic-client-id', googleClientSecret: randomBytes(32).toString('base64url'), googleCallbackUrl: 'https://api.lens.example/v1/auth/google/callback' });
  it('browser authorization có state/nonce/PKCE và chỉ identity scopes', () => {
    const service = new GoogleOAuthService(browserConfig());
    const url = new URL(service.authorizationUrl('state', 'nonce', 'verifier'));
    expect(url.origin).toBe('https://accounts.google.com'); expect(url.searchParams.get('state')).toBe('state');
    expect(url.searchParams.get('nonce')).toBe('nonce'); expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('code_challenge')).toBe(createHash('sha256').update('verifier').digest('base64url'));
    expect(url.searchParams.get('redirect_uri')).toBe('https://api.lens.example/v1/auth/google/callback');
    expect(() => new GoogleOAuthService(Object.assign(config(), { googleClientId: '', googleClientSecret: '' })).authorizationUrl('s', 'n', 'v')).toThrow();
  });
  it('server đổi code rồi kiểm audience/nonce; nonce sai không nhận danh tính', async () => {
    const cfg = browserConfig(), service = new GoogleOAuthService(cfg);
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ id_token: 'synthetic-id-token' }), { status: 200 }));
    const payload = { iss: 'https://accounts.google.com', aud: cfg.googleClientId, sub: 'browser-sub', iat: 1, exp: 2, email: 'User@Example.com', email_verified: true, nonce: 'expected-nonce' };
    const verifier = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken').mockResolvedValue(new LoginTicket('', payload));
    expect(await service.exchangeCode('synthetic-code', 'synthetic-verifier', createHash('sha256').update(payload.nonce).digest('hex'))).toEqual({ subject: 'browser-sub', email: 'user@example.com' });
    expect(verifier).toHaveBeenCalledWith({ idToken: 'synthetic-id-token', audience: cfg.googleClientId });
    const [url, options] = fetchMock.mock.calls[0]; expect(url).toBe('https://oauth2.googleapis.com/token');
    const body = options!.body as URLSearchParams;
    expect(body.get('grant_type')).toBe('authorization_code'); expect(body.get('redirect_uri')).toBe(cfg.googleCallbackUrl);
    expect(body.get('code_verifier')).toBe('synthetic-verifier'); expect(body.get('client_secret')).toBe(cfg.googleClientSecret);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id_token: 'synthetic-id-token' })));
    await expect(service.exchangeCode('c', 'v', 'wrong')).rejects.toMatchObject({ status: 401 });
  });
  it('Google code invalid/429/timeout có fallback, không retry authorization code', async () => {
    const service = new GoogleOAuthService(browserConfig());
    const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 400 }));
    await expect(service.exchangeCode('c', 'v', 'n')).rejects.toMatchObject({ status: 401 });
    spy.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    await expect(service.exchangeCode('c', 'v', 'n')).rejects.toMatchObject({ status: 503 });
    spy.mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    await expect(service.exchangeCode('c', 'v', 'n')).rejects.toMatchObject({ status: 503 });
    expect(spy).toHaveBeenCalledTimes(3);
  });
});
