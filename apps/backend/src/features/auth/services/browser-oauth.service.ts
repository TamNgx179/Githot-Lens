import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHash, createHmac } from 'node:crypto';
import { OAuthAttempt } from '../../oauth/schemas/oauth-attempt.schema.js';
import { OAuthGrant } from '../../oauth/schemas/oauth-grant.schema.js';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';
import { GoogleOAuthService } from '../../oauth/services/google-oauth.service.js';
import { AuthService } from '../auth.service.js';
import { opaqueToken, tokenHash, Principal, SessionService } from '../security/session.service.js';
import { OAuthStartDto, OAuthExchangeDto } from '../dto/auth.dto.js';
export const pkceHash = (value: string) => createHash('sha256').update(value).digest('base64url');
@Injectable()
export class BrowserOAuthService {
  constructor(@InjectModel(OAuthAttempt.name) private readonly attempts: Model<OAuthAttempt>,
    @InjectModel(OAuthGrant.name) private readonly grants: Model<OAuthGrant>, private readonly config: Configuration,
    private readonly google: GoogleOAuthService, private readonly auth: AuthService, private readonly sessions: SessionService) {}
  private verifier(state: string) { return createHmac('sha256', this.config.jwtSecret).update('google-pkce:' + state).digest('base64url'); }
  async start(dto: OAuthStartDto, principal?: Principal) {
    if (dto.purpose !== 'login' && !principal) throw new UnauthorizedException({ code: 'REAUTH_REQUIRED' });
    const state = opaqueToken(), nonce = opaqueToken();
    const authorizationUrl = this.google.authorizationUrl(state, nonce, this.verifier(state));
    await this.attempts.create({ stateHash: tokenHash(state), nonceHash: tokenHash(nonce), challenge: dto.challenge,
      purpose: dto.purpose, userId: principal?.userId, authVersion: principal?.authVersion, expiresAt: new Date(Date.now() + 10 * 60000) });
    return { authorizationUrl, state, redirectUri: this.config.mobileCallbackUrl, expiresIn: 600 };
  }
  async callback(state?: string, code?: string, providerError?: string) {
    if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state)) throw new BadRequestException({ code: 'OAUTH_STATE_INVALID' });
    // Atomic claim trước exchange; state hết hạn/replay không bao giờ gọi Google.
    const attempt = await this.attempts.findOneAndUpdate({ stateHash: tokenHash(state), consumedAt: { $exists: false }, expiresAt: { $gt: new Date() } },
      { $set: { consumedAt: new Date() } }, { returnDocument: 'after' }).select('+nonceHash');
    if (!attempt) throw new BadRequestException({ code: 'OAUTH_STATE_INVALID' });
    const redirect = new URL(this.config.mobileCallbackUrl);
    const params = new URLSearchParams({ state });
    try {
      if (providerError) { params.set('error', providerError === 'access_denied' ? 'OAUTH_CANCELLED' : 'GOOGLE_UNAVAILABLE'); }
      else {
        if (!code || code.length > 4096) throw new BadRequestException({ code: 'GOOGLE_CODE_INVALID' });
        const identity = await this.google.exchangeCode(code, this.verifier(state), attempt.nonceHash);
        const principal = attempt.userId ? { userId: attempt.userId, authVersion: attempt.authVersion!, roles: [], sessionId: '' } : undefined;
        const user = attempt.purpose === 'login' ? await this.auth.resolveGoogle(identity) :
          await this.auth.googleForAccount(identity, principal!, attempt.purpose as 'link' | 'reauth', false);
        if (!user) throw new UnauthorizedException({ code: 'SESSION_INVALID' });
        const handoff = opaqueToken();
        await this.grants.create({ codeHash: tokenHash(handoff), challenge: attempt.challenge, purpose: attempt.purpose,
          userId: String(user._id), authVersion: user.authVersion, subject: identity.subject, email: identity.email, expiresAt: new Date(Date.now() + 60000) });
        params.set('code', handoff);
      }
    } catch (error: any) {
      const value = error.getResponse?.();
      const safe = ['ACCOUNT_LINK_REQUIRED', 'ACCOUNT_LINK_CONFLICT', 'GOOGLE_IDENTITY_MISMATCH', 'SESSION_INVALID'];
      params.set('error', safe.includes(value?.code) ? value.code : 'GOOGLE_UNAVAILABLE');
    }
    redirect.search = params.toString();
    return redirect.toString(); // Không access/refresh/Google token trong URL.
  }
  async exchange(dto: OAuthExchangeDto, principal?: Principal) {
    const grant = await this.grants.findOneAndUpdate({ codeHash: tokenHash(dto.code), challenge: pkceHash(dto.verifier),
      purpose: { $in: ['login', 'link', 'reauth'] }, consumedAt: { $exists: false }, expiresAt: { $gt: new Date() },
      $or: [{ purpose: 'login' }, { userId: principal?.userId || '', authVersion: principal?.authVersion ?? -1 }] },
      { $set: { consumedAt: new Date() } }, { returnDocument: 'after' }).select('+subject +email');
    if (!grant) throw new UnauthorizedException({ code: 'OAUTH_EXCHANGE_INVALID' });
    if (grant.purpose === 'login') return this.sessions.issue(grant.userId, 'mobile', grant.authVersion);
    await this.auth.googleForAccount({ subject: grant.subject!, email: grant.email! }, principal!, grant.purpose as 'link' | 'reauth');
    if (grant.purpose === 'link') return { ok: true };
    const proof = opaqueToken();
    await this.grants.create({ codeHash: tokenHash(proof), challenge: 'proof', purpose: 'proof', userId: grant.userId,
      authVersion: grant.authVersion, expiresAt: new Date(Date.now() + 2 * 60000) });
    return { reauthToken: proof, expiresIn: 120 };
  }
}
