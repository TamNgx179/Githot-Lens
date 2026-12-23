import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

const whole = (value: string | undefined, fallback: number) => /^[1-9]\d{0,8}$/.test(value ?? '') ? Number(value) : fallback;

/** Every value is required: a partly configured bot stays off. Secrets are never put in errors or logs. */
@Injectable()
export class ZaloBotConfig {
  readonly enabled: boolean = process.env.ZALO_BOT_ENABLED === 'true';
  readonly token: string = process.env.ZALO_BOT_TOKEN || '';
  readonly webhookSecret: string = process.env.ZALO_BOT_WEBHOOK_SECRET || '';
  readonly botUrl: string = process.env.ZALO_BOT_URL || '';
  /** `polling` is for trying the bot on a developer machine without a public address. */
  readonly mode: string = process.env.ZALO_BOT_MODE || 'webhook';
  /** Optional: only needed when Zalo does not return the name that people see in mentions. */
  readonly botName: string = process.env.ZALO_BOT_NAME || '';
  readonly debugShape: boolean = process.env.ZALO_BOT_DEBUG_SHAPE === 'true';
  /** Limits of the Zalo plan; the defaults are the free Basic plan. Zalo has no API for them, so change these after an upgrade. */
  readonly limits = { messages: whole(process.env.ZALO_BOT_MONTHLY_LIMIT, 3000), users: whole(process.env.ZALO_BOT_USER_LIMIT, 50), groups: whole(process.env.ZALO_BOT_GROUP_LIMIT, 3) };
  production(): boolean { return process.env.NODE_ENV === 'production'; }
  shapeLog(): boolean { return this.debugShape && !this.production(); }
  webhookReady(): boolean { return this.mode === 'webhook' && this.ready(); }
  ready(): boolean {
    if (this.mode !== 'webhook' && (this.mode !== 'polling' || this.production())) return false;
    if (!this.enabled || !/^[A-Za-z0-9:_.-]{16,512}$/.test(this.token) || !/^[A-Za-z0-9_-]{32,256}$/.test(this.webhookSecret)) return false;
    try {
      const url = new URL(this.botUrl);
      return url.protocol === 'https:' && !url.username && !url.password && this.botUrl.length <= 512;
    } catch { return false; }
  }
  /** Constant-time comparison of fixed-length digests, so neither content nor length leaks. */
  verifySecret(value: unknown): boolean {
    const digest = (text: string) => createHash('sha256').update(text).digest();
    return typeof value === 'string' && value.length <= 512 && timingSafeEqual(digest(value), digest(this.webhookSecret)) && this.webhookReady();
  }
  private key(purpose: string) { return Buffer.from(hkdfSync('sha256', this.webhookSecret, 'githot-lens-zalo', purpose, 32)); }
  ticketHash(ticket: string) { return createHmac('sha256', this.key('link-ticket')).update(ticket).digest('hex'); }
  /** Short-lived message content is unreadable in the database and bound to its row. */
  seal(value: unknown, row: string): string {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', this.key('payload'), iv).setAAD(Buffer.from(row));
    const body = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
  }
  open<T>(value: string | undefined, row: string): T | null {
    try {
      const raw = Buffer.from(value!, 'base64url'), cipher = createDecipheriv('aes-256-gcm', this.key('payload'), raw.subarray(0, 12)).setAAD(Buffer.from(row));
      cipher.setAuthTag(raw.subarray(12, 28));
      return JSON.parse(Buffer.concat([cipher.update(raw.subarray(28)), cipher.final()]).toString()) as T;
    } catch { return null; }
  }
}
