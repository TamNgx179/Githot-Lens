import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

@Injectable()
export class CalendarConfig {
  readonly enabled = process.env.CALENDAR_ENABLED === 'true';
  readonly clientId = process.env.CALENDAR_GOOGLE_CLIENT_ID || process.env.GOOGLE_OAUTH_CLIENT_ID || '';
  readonly clientSecret = process.env.CALENDAR_GOOGLE_CLIENT_SECRET || process.env.GOOGLE_OAUTH_CLIENT_SECRET || '';
  readonly key = process.env.CALENDAR_TOKEN_KEY || '';
  readonly redisUrl = process.env.REDIS_URL || '';
  readonly webhookUrl = process.env.CALENDAR_WEBHOOK_URL || '';
  // Conservative project policy, not claimed Google quota allocation.
  readonly projectPerMinute = Number(process.env.CALENDAR_PROJECT_RPM || 120);
  readonly connectionPerMinute = Number(process.env.CALENDAR_CONNECTION_RPM || 30);
  ready() {
    if (!this.enabled || !this.clientId || !this.clientSecret || !/^[a-f0-9]{64}$/i.test(this.key)) return false;
    try {
      const redis = new URL(this.redisUrl);
      if (!['redis:', 'rediss:'].includes(redis.protocol)) return false;
      if (this.webhookUrl) {
        const url = new URL(this.webhookUrl);
        if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
          url.pathname !== '/v1/integrations/google-calendar/webhook' || ['localhost', '127.0.0.1', '::1'].includes(url.hostname)) return false;
      }
      return Number.isSafeInteger(this.projectPerMinute) && this.projectPerMinute >= 3 &&
        Number.isSafeInteger(this.connectionPerMinute) && this.connectionPerMinute >= 3;
    } catch { return false; }
  }
  require() { if (!this.ready()) throw new ServiceUnavailableException({ code: 'CALENDAR_NOT_CONFIGURED' }); }
  encrypt(value: object) {
    this.require(); const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', Buffer.from(this.key, 'hex'), iv);
    const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return [iv, cipher.getAuthTag(), body].map(part => part.toString('base64url')).join('.');
  }
  decrypt(value: string): Record<string, any> {
    this.require(); const [iv, tag, body] = value.split('.').map(part => Buffer.from(part, 'base64url'));
    const cipher = createDecipheriv('aes-256-gcm', Buffer.from(this.key, 'hex'), iv); cipher.setAuthTag(tag);
    return JSON.parse(Buffer.concat([cipher.update(body), cipher.final()]).toString());
  }
}
