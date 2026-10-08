import { BadRequestException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { OAuthAttempt } from '../../oauth/schemas/oauth-attempt.schema.js';
import { OAuthGrant } from '../../oauth/schemas/oauth-grant.schema.js';
import { GoogleOAuthService } from '../../oauth/services/google-oauth.service.js';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';
import { AuthService } from '../auth.service.js';
import { SessionService, Principal, opaqueToken, tokenHash } from '../security/session.service.js';
import { NativeGoogleDto, NativeGoogleStartDto } from '../dto/auth.dto.js';
@Injectable()
export class NativeGoogleService {
  constructor(@InjectModel(OAuthAttempt.name) private readonly attempts: Model<OAuthAttempt>,
    @InjectModel(OAuthGrant.name) private readonly grants: Model<OAuthGrant>,
    private readonly google: GoogleOAuthService, private readonly auth: AuthService,
    private readonly sessions: SessionService, private readonly config: Configuration) {}
  async start(dto: NativeGoogleStartDto, principal?: Principal) {
    if (!this.config.googleAudiences.length) throw new ServiceUnavailableException({ code: 'GOOGLE_NOT_CONFIGURED' });
    if (dto.purpose !== 'login' && !principal) throw new UnauthorizedException({ code: 'REAUTH_REQUIRED' });
    if (dto.purpose === 'login' && principal) throw new BadRequestException({ code: 'LOGOUT_REQUIRED' });
    const challengeId = opaqueToken(), nonce = tokenHash(opaqueToken());
    await this.attempts.create({ stateHash: tokenHash(challengeId), nonceHash: nonce,
      challenge: 'native:' + (principal?.sessionId || 'login'), purpose: dto.purpose,
      userId: principal?.userId, authVersion: principal?.authVersion, expiresAt: new Date(Date.now() + 5 * 60000) });
    return { challengeId, nonce, expiresIn: 300 };
  }
  async complete(dto: NativeGoogleDto, principal?: Principal) {
    // Account operations bind to the exact Lens session. Wrong owner cannot consume the challenge.
    const attempt = await this.attempts.findOneAndUpdate({ stateHash: tokenHash(dto.challengeId),
      challenge: 'native:' + (principal?.sessionId || 'login'), consumedAt: { $exists: false }, expiresAt: { $gt: new Date() },
      $or: [{ purpose: 'login', userId: { $exists: false } }, { userId: principal?.userId || '', authVersion: principal?.authVersion ?? -1 }] },
      { $set: { consumedAt: new Date() } }, { returnDocument: 'after' }).select('+nonceHash');
    if (!attempt) throw new UnauthorizedException({ code: 'GOOGLE_CHALLENGE_INVALID' });
    const identity = await this.google.verifyIdentity(dto.idToken, attempt.nonceHash);
    if (attempt.purpose === 'login') {
      const user = await this.auth.resolveGoogle(identity);
      return this.sessions.issue(String(user._id), 'mobile', user.authVersion);
    }
    await this.auth.googleForAccount(identity, principal!, attempt.purpose as 'link' | 'reauth');
    if (attempt.purpose === 'link') return { ok: true };
    const proof = opaqueToken();
    await this.grants.create({ codeHash: tokenHash(proof), challenge: 'proof', purpose: 'proof',
      userId: principal!.userId, authVersion: principal!.authVersion, expiresAt: new Date(Date.now() + 2 * 60000) });
    return { reauthToken: proof, expiresIn: 120 };
  }
}
