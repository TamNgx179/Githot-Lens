import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { OAuth2Client } from 'google-auth-library';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';
@Injectable()
export class GoogleOAuthService {
  private readonly verifier = new OAuth2Client();
  constructor(private readonly config: Configuration) {}
  async verifyIdentity(idToken: string) {
    if (!this.config.googleAudiences.length) throw new ServiceUnavailableException({ code: 'GOOGLE_NOT_CONFIGURED' });
    try {
      const ticket = await this.verifier.verifyIdToken({ idToken, audience: this.config.googleAudiences });
      const payload = ticket.getPayload();
      if (!payload?.sub || !payload.email || !payload.email_verified) throw new Error('Invalid identity');
      return { subject: payload.sub, email: payload.email.toLowerCase().trim() };
    } catch (error: any) {
      if (['ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', 'EAI_AGAIN'].includes(error.code) || error.response?.status >= 500) throw new ServiceUnavailableException({ code: 'GOOGLE_UNAVAILABLE' });
      throw new UnauthorizedException({ code: 'GOOGLE_TOKEN_INVALID' });
    }
  }
}
