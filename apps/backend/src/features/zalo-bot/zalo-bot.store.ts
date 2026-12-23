import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type Connection } from 'mongoose';
import type { ScheduleWarning } from '../calendar/calendar-evidence.js';
import type { RepeatRule } from '../calendar/calendar-options.js';

export interface ZaloLink { _id: string; linkId: string; zaloId: string; displayName: string | null; linkedAt: Date; consentVersion: number; consentAt: Date; revision: number }
export interface ZaloCode { _id: string; codeHash: string; createdAt: Date; expiresAt: Date; consentVersion: number; zaloId?: string; displayName?: string | null }
export type ZaloEventKind = 'code' | 'confirm' | 'cancel' | 'text' | 'media' | 'too-long' | 'usage';
/** Work item, then replay record. It never contains message text, and once done no Zalo id either. */
export interface ZaloEvent {
  _id: string; zaloId: string; kind: ZaloEventKind; state: 'pending' | 'done'; stage: 'work' | 'reply'; createdAt: Date; dueAt: Date; expiresAt: Date;
  attempts: number; failures: number; lease?: string; leaseUntil?: Date; sending?: boolean;
}
/** Encrypted content needed to finish one message; removed when finished and by a short TTL. */
export interface ZaloPayload { _id: string; zaloId: string; sealed: string; expiresAt: Date }
export interface ZaloDraftContent { title: string; date: string; start?: string; end?: string; endDate?: string; allDay?: boolean; location?: string; recurrence?: RepeatRule; recurrenceNeedsReview?: boolean }
export type ZaloPushState = 'pending' | 'sending' | 'retry' | 'sent' | 'skipped' | 'failed';
/** Outbox entry on the first draft of a message, written in the same transaction as the drafts. `count` drafts share it. */
export interface ZaloDraftPush { state: ZaloPushState; count: number; attempts: number; at: Date; nextAt?: Date; devices?: string[]; code?: string }
export interface ZaloDraft { _id: string; userId: string; draft: ZaloDraftContent; warnings?: ScheduleWarning[]; createdAt: Date; expiresAt: Date; push?: ZaloDraftPush }

const DAY = 86400_000, QUOTA = 'quota-pause';
export const ZALO_COLLECTIONS = { links: 'zalo_links', codes: 'zalo_link_codes', events: 'zalo_events', payloads: 'zalo_payloads', drafts: 'zalo_drafts', limits: 'zalo_limits' } as const;

/** Removes the link and everything derived from it. Shared by unlinking and account deletion, inside their transaction. */
export async function removeZaloData(connection: Connection, userId: string, session: mongo.ClientSession, keepEvent?: string): Promise<boolean> {
  const db = connection.db!, link = await db.collection<ZaloLink>(ZALO_COLLECTIONS.links).findOneAndDelete({ _id: userId }, { session });
  await db.collection<ZaloCode>(ZALO_COLLECTIONS.codes).deleteOne({ _id: userId }, { session });
  await db.collection<ZaloDraft>(ZALO_COLLECTIONS.drafts).deleteMany({ userId }, { session });
  if (link) {
    await db.collection<ZaloPayload>(ZALO_COLLECTIONS.payloads).deleteMany({ zaloId: link.zaloId, ...(keepEvent ? { _id: { $ne: keepEvent } } : {}) }, { session });
    // Waiting messages stop here; the anonymous record stays so a redelivery cannot run again.
    await db.collection<ZaloEvent>(ZALO_COLLECTIONS.events).updateMany({ zaloId: link.zaloId, ...(keepEvent ? { _id: { $ne: keepEvent } } : {}) },
      { $set: { state: 'done' }, $unset: { zaloId: '', lease: '', leaseUntil: '', sending: '' } }, { session });
  }
  return !!link;
}

@Injectable()
export class ZaloBotStore implements OnModuleInit {
  readonly links: mongo.Collection<ZaloLink>;
  readonly codes: mongo.Collection<ZaloCode>;
  readonly events: mongo.Collection<ZaloEvent>;
  readonly payloads: mongo.Collection<ZaloPayload>;
  readonly drafts: mongo.Collection<ZaloDraft>;
  readonly limits: mongo.Collection<{ _id: string; count: number; expiresAt: Date; until?: Date; owner?: string }>;
  constructor(@InjectConnection() readonly connection: Connection) {
    const db = connection.db!;
    this.links = db.collection(ZALO_COLLECTIONS.links); this.codes = db.collection(ZALO_COLLECTIONS.codes); this.events = db.collection(ZALO_COLLECTIONS.events);
    this.payloads = db.collection(ZALO_COLLECTIONS.payloads); this.drafts = db.collection(ZALO_COLLECTIONS.drafts); this.limits = db.collection(ZALO_COLLECTIONS.limits);
  }
  async onModuleInit() {
    // `_id` is the Lens user, so these two indexes make the link one-to-one in both directions.
    await this.links.createIndex({ zaloId: 1 }, { unique: true });
    await this.codes.createIndex({ codeHash: 1 }, { unique: true });
    await this.codes.createIndex({ zaloId: 1 }, { unique: true, partialFilterExpression: { zaloId: { $exists: true } } });
    await this.events.createIndex({ state: 1, dueAt: 1 });
    await this.events.createIndex({ zaloId: 1, state: 1, createdAt: 1 });
    await this.payloads.createIndex({ zaloId: 1 });
    await this.drafts.createIndex({ userId: 1, createdAt: -1 });
    await this.drafts.createIndex({ 'push.state': 1, createdAt: 1 });
    for (const collection of [this.codes, this.events, this.payloads, this.drafts, this.limits]) await (collection as mongo.Collection<any>).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }
  /** Fixed-window counter shared by API and worker. Returns the number of uses, this one included. */
  async hit(key: string, windowMs: number): Promise<number> {
    const bucket = Math.floor(Date.now() / windowMs), _id = `${key}:${bucket}`;
    const update = () => this.limits.findOneAndUpdate({ _id }, { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((bucket + 1) * windowMs + 60_000) } }, { upsert: true, returnDocument: 'after' });
    return (await update().catch(error => { if (error?.code === 11000) return update(); throw error; }))!.count;
  }
  /** One poller at a time across processes. */
  async holdPoller(owner: string, ms: number): Promise<boolean> {
    const now = new Date(), until = new Date(+now + ms);
    try {
      await this.limits.updateOne({ _id: 'poller', $or: [{ until: { $lte: now } }, { owner }] }, { $set: { owner, until, expiresAt: new Date(+until + DAY), count: 1 } }, { upsert: true });
      return true;
    } catch (error: any) { if (error?.code === 11000) return false; throw error; }
  }
  async releasePoller(owner: string) { await this.limits.deleteOne({ _id: 'poller', owner }); }

  /** Monthly quota: `paused` skips and counts the reply; `probe` lets one through to see whether it recovered. */
  async quotaState(): Promise<'open' | 'probe' | 'paused'> {
    const row = await this.limits.findOne({ _id: QUOTA });
    if (!row) return 'open';
    if (+row.until! <= Date.now()) return 'probe';
    await this.limits.updateOne({ _id: QUOTA }, { $inc: { count: 1 } });
    return 'paused';
  }
  /** Tries again after six hours, or at the start of the next month in Vietnam if that is sooner. */
  async pauseReplies(): Promise<void> {
    const now = new Date(), local = new Date(+now + 7 * 3600_000), month = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - 7 * 3600_000;
    const until = new Date(Math.min(+now + 6 * 3600_000, month + 60_000));
    try {
      const row = await this.limits.findOneAndUpdate({ _id: QUOTA, until: { $lte: now } }, { $set: { until, expiresAt: new Date(+until + 7 * DAY) }, $inc: { count: 1 } }, { upsert: true, returnDocument: 'after' });
      console.warn(`ZALO_BOT_QUOTA_PAUSED skippedReplies=${row!.count} retryAt=${until.toISOString()}`);
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
      await this.limits.updateOne({ _id: QUOTA }, { $inc: { count: 1 } });
    }
  }
  async resumeReplies(): Promise<void> {
    const row = await this.limits.findOneAndDelete({ _id: QUOTA });
    if (row) console.warn(`ZALO_BOT_QUOTA_RESUMED skippedReplies=${row.count}`);
  }
  async used(key: string, windowMs: number): Promise<number> { return (await this.limits.findOne({ _id: `${key}:${Math.floor(Date.now() / windowMs)}` }))?.count ?? 0; }
}
