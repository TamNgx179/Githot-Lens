import 'reflect-metadata';
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import { OAuth2Client, LoginTicket } from 'google-auth-library';
import { Configuration } from '../src/infrastructure/config/configuration.module.js';
import { GoogleOAuthService } from '../src/features/oauth/services/google-oauth.service.js';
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
});
