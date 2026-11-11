import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';
import { createHash } from 'node:crypto';
@Injectable()
export class GoogleOAuthService {
  private readonly verifier = new OAuth2Client();
  constructor(private readonly config: Configuration) {}
  authorizationUrl(state: string, nonce: string, verifier: string) {
    if (!this.config.googleClientId || !this.config.googleClientSecret) throw new ServiceUnavailableException({ code: 'GOOGLE_NOT_CONFIGURED' });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: this.config.googleClientId, redirect_uri: this.config.googleCallbackUrl,
      response_type: 'code', scope: 'openid email profile', state, nonce, access_type: 'online', prompt: 'select_account',
      code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') }).toString();
    return url.toString();
  }
  async exchangeCode(code: string, verifier: string, nonceHash: string) {
    if (!this.config.googleClientId || !this.config.googleClientSecret) throw new ServiceUnavailableException({ code: 'GOOGLE_NOT_CONFIGURED' });
    try {
      const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, code_verifier: verifier,
          client_id: this.config.googleClientId, client_secret: this.config.googleClientSecret,
          redirect_uri: this.config.googleCallbackUrl, grant_type: 'authorization_code' }) });
      if (response.status >= 500 || response.status === 429) throw new ServiceUnavailableException({ code: 'GOOGLE_UNAVAILABLE' });
      if (!response.ok) throw new UnauthorizedException({ code: 'GOOGLE_CODE_INVALID' });
      const result = await response.json() as { id_token?: string };
      if (!result.id_token) throw new UnauthorizedException({ code: 'GOOGLE_TOKEN_INVALID' });
      const ticket = await this.verifier.verifyIdToken({ idToken: result.id_token, audience: this.config.googleClientId });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email || !payload.email_verified ||
        createHash('sha256').update(String((payload as any).nonce || '')).digest('hex') !== nonceHash) throw new UnauthorizedException({ code: 'GOOGLE_NONCE_INVALID' });
      // Chỉ dùng danh tính. Không lưu token Google hay Calendar scope.
      return { subject: payload.sub, email: payload.email.toLowerCase().trim(), ...(typeof payload.name === 'string' ? { displayName: payload.name } : {}) };
    } catch (error: any) {
      if (error.getStatus) throw error;
      if (['TimeoutError', 'AbortError', 'TypeError'].includes(error.name) || error.code || error.response?.status >= 500) throw new ServiceUnavailableException({ code: 'GOOGLE_UNAVAILABLE' });
      throw new UnauthorizedException({ code: 'GOOGLE_TOKEN_INVALID' });
    }
  }
  async verifyIdentity(idToken: string, expectedNonce?: string) {
    if (!this.config.googleAudiences.length) throw new ServiceUnavailableException({ code: 'GOOGLE_NOT_CONFIGURED' });
    try {
      const ticket = await this.verifier.verifyIdToken({ idToken, audience: this.config.googleAudiences });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email || !payload.email_verified) throw new Error('Invalid identity');
      if (expectedNonce && (payload as any).nonce !== expectedNonce) throw new Error('Invalid nonce');
      return { subject: payload.sub, email: payload.email.toLowerCase().trim(), ...(typeof payload.name === 'string' ? { displayName: payload.name } : {}) };
    } catch (error: any) {
      if (['ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', 'EAI_AGAIN'].includes(error.code) || error.response?.status >= 500) throw new ServiceUnavailableException({ code: 'GOOGLE_UNAVAILABLE' });
      throw new UnauthorizedException({ code: 'GOOGLE_TOKEN_INVALID' });
    }
  }
}
