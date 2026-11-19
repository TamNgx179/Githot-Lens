import { Global, Injectable, Module } from '@nestjs/common';

@Injectable()
export class Configuration {
  readonly mongoUri = process.env.MONGODB_URI || '';
  readonly jwtSecret = process.env.JWT_ACCESS_SECRET || '';
  readonly issuer = 'githot-lens';
  readonly audience = 'githot-lens-api';
  readonly accessSeconds = 300;
  readonly refreshSeconds = 30 * 24 * 60 * 60;
  readonly webOrigins = (process.env.WEB_ORIGINS || '').split(',').filter(Boolean);
  readonly googleAudiences = (process.env.GOOGLE_CLIENT_IDS || '').split(',').filter(Boolean);
  readonly allowLegacyGoogleIdToken = false; // compatibility tests only; native clients must use nonce challenge
  readonly smtpUrl = process.env.SMTP_URL || '';
  readonly mailFrom = process.env.MAIL_FROM || '';
  readonly publicDeletionUrl = process.env.PUBLIC_DELETION_URL || '';
  readonly publicPrivacyUrl = process.env.PUBLIC_PRIVACY_URL || '';
  readonly publicAuthUrl = process.env.PUBLIC_AUTH_URL || '';
  readonly googleClientId = process.env.GOOGLE_OAUTH_CLIENT_ID || '';
  readonly googleClientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET || '';
  readonly googleCallbackUrl = process.env.GOOGLE_OAUTH_REDIRECT_URI || 'https://api.githotlens.example/v1/auth/google/callback';
  readonly mobileCallbackUrl = 'githotlens://auth/google';
  readonly mobileActionUrl = 'githotlens://auth/action';
  /**
   * Reverse proxies in front of the API (0 = direct). Only set when the API port is reachable solely
   * through those proxies; otherwise a client could forge X-Forwarded-For and dodge the auth limiter.
   */
  readonly trustProxyHops = Number(process.env.TRUST_PROXY_HOPS || 0);
  validate() {
    if (!Number.isSafeInteger(this.trustProxyHops) || this.trustProxyHops < 0 || this.trustProxyHops > 3) throw new Error('TRUST_PROXY_HOPS phải là số nguyên 0..3.');
    if (!this.mongoUri || Buffer.byteLength(this.jwtSecret) < 32) throw new Error('Cần MONGODB_URI và JWT_ACCESS_SECRET ngẫu nhiên ít nhất 32 byte.');
    // Credentials Google/SMTP có thể bổ sung sau; endpoint fail closed, không giả đã gửi email.
    if (this.publicAuthUrl && (!this.publicAuthUrl.startsWith('https://') || new URL(this.publicAuthUrl).username || new URL(this.publicAuthUrl).password || new URL(this.publicAuthUrl).search || new URL(this.publicAuthUrl).hash)) throw new Error('PUBLIC_AUTH_URL phải là HTTPS URI cố định.');
    if (!this.googleCallbackUrl.startsWith('https://') || new URL(this.googleCallbackUrl).username || new URL(this.googleCallbackUrl).password || new URL(this.googleCallbackUrl).search || new URL(this.googleCallbackUrl).hash) throw new Error('Google callback phải là HTTPS URI cố định.');
    for (const value of [this.publicDeletionUrl, this.publicPrivacyUrl].filter(Boolean)) {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('Public account URLs must be fixed HTTPS URLs.');
    }
    if (this.webOrigins.some(origin => !origin.startsWith('https://') || new URL(origin).origin !== origin)) throw new Error('WEB_ORIGINS phải là HTTPS origin chính xác.');
  }
}
@Global()
@Module({ providers: [Configuration], exports: [Configuration] })
export class ConfigurationModule {}
