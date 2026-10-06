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
  readonly smtpUrl = process.env.SMTP_URL || '';
  readonly mailFrom = process.env.MAIL_FROM || '';
  readonly publicAuthUrl = process.env.PUBLIC_AUTH_URL || '';
  validate() {
    if (!this.mongoUri || Buffer.byteLength(this.jwtSecret) < 32) throw new Error('Cần MONGODB_URI và JWT_ACCESS_SECRET ngẫu nhiên ít nhất 32 byte.');
    if (!this.smtpUrl || !this.mailFrom || !this.publicAuthUrl.startsWith('https://')) throw new Error('Cần SMTP_URL, MAIL_FROM và PUBLIC_AUTH_URL HTTPS.');
    if (this.webOrigins.some(origin => !origin.startsWith('https://') || new URL(origin).origin !== origin)) throw new Error('WEB_ORIGINS phải là HTTPS origin chính xác.');
  }
}
@Global()
@Module({ providers: [Configuration], exports: [Configuration] })
export class ConfigurationModule {}
