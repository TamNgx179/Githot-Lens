import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { mongo, type Connection } from 'mongoose';
import type { ScheduleWarning } from '../calendar/calendar-evidence.js';
import type { RepeatRule } from '../calendar/calendar-options.js';

export interface ZaloLink { _id: string; linkId: string; zaloId: string; displayName: string | null; linkedAt: Date; consentVersion: number; consentAt: Date; revision: number }
/** One-time link sent to an unlinked Zalo account; `_id` is that account, so only its newest link works. The private chat id is sealed. */
export interface ZaloTicket { _id: string; ticketHash: string; displayName: string | null; sealed: string; expiresAt: Date }
export type ZaloEventKind = 'linked' | 'confirm' | 'undo' | 'cancel' | 'text' | 'media' | 'too-long' | 'usage';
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
export interface ZaloDraft { _id: string; userId: string; draft: ZaloDraftContent; warnings?: ScheduleWarning[]; createdAt: Date; expiresAt: Date; push?: ZaloDraftPush;
  /** Zalo name of the group member whose message listed this user's e-mail. */ sharedBy?: string;
  /** The bot has asked "is this right?" in one chat. Until then the app does not show the draft; without an answer it becomes an ordinary draft. */
  ask?: { chat: string; until: Date; shareWith: string[]; shared: boolean };
  /** Confirmed in Zalo, but only the phone can write it: the app saves it to the device calendar. */ approved?: boolean;
  /** Opened from the bell or from its push notification. */ readAt?: Date }
/** Drafts that belong to the app now. */
export const released = (now = new Date()) => ({ $or: [{ ask: { $exists: false } }, { 'ask.until': { $lte: now } }] });

/** Counts per day in Vietnam (`d:2026-12-23`), and groups seen lately (`g:<hashed chat id>`). No person and no content. */
export interface ZaloUsage { _id: string; sent?: number; skipped?: number; expiresAt: Date }
/** `saving`: hints are dropped. `critical`: new schedules go straight to the app. `exhausted`: Zalo refuses messages. */
export type ZaloLevel = 'normal' | 'saving' | 'critical' | 'exhausted';
export type ZaloUsageSummary = { level: ZaloLevel; month: string; sent: number; skipped: number; limit: number; observedSince: string | null; days: { date: string; sent: number; skipped: number }[];
  users: number; userLimit: number; groups: number; groupLimit: number; retryAt: string | null };
const vietnamDay = (at: number) => new Date(at + 7 * 3600_000).toISOString().slice(0, 10);
export function zaloLevel(sent: number, limit: number, paused: boolean): ZaloLevel {
  return paused ? 'exhausted' : sent >= limit * .95 ? 'critical' : sent >= limit * .8 ? 'saving' : 'normal';
}

const DAY = 86400_000, QUOTA = 'quota-pause';
export const ZALO_COLLECTIONS = { links: 'zalo_links', tickets: 'zalo_link_tickets', events: 'zalo_events', payloads: 'zalo_payloads', drafts: 'zalo_drafts', limits: 'zalo_limits', usage: 'zalo_usage' } as const;

/** Removes the link and everything derived from it. Shared by unlinking and account deletion, inside their transaction. */
export async function removeZaloData(connection: Connection, userId: string, session: mongo.ClientSession, keepEvent?: string): Promise<boolean> {
  const db = connection.db!, link = await db.collection<ZaloLink>(ZALO_COLLECTIONS.links).findOneAndDelete({ _id: userId }, { session });
  await db.collection<ZaloDraft>(ZALO_COLLECTIONS.drafts).deleteMany({ userId }, { session });
  if (link) {
    await db.collection<ZaloTicket>(ZALO_COLLECTIONS.tickets).deleteOne({ _id: link.zaloId }, { session });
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
  readonly tickets: mongo.Collection<ZaloTicket>;
  readonly events: mongo.Collection<ZaloEvent>;
  readonly payloads: mongo.Collection<ZaloPayload>;
  readonly drafts: mongo.Collection<ZaloDraft>;
  readonly limits: mongo.Collection<{ _id: string; count: number; expiresAt: Date; until?: Date; owner?: string }>;
  readonly usage: mongo.Collection<ZaloUsage>;
  constructor(@InjectConnection() readonly connection: Connection) {
    const db = connection.db!;
    this.links = db.collection(ZALO_COLLECTIONS.links); this.tickets = db.collection(ZALO_COLLECTIONS.tickets); this.events = db.collection(ZALO_COLLECTIONS.events);
    this.payloads = db.collection(ZALO_COLLECTIONS.payloads); this.drafts = db.collection(ZALO_COLLECTIONS.drafts); this.limits = db.collection(ZALO_COLLECTIONS.limits); this.usage = db.collection(ZALO_COLLECTIONS.usage);
  }
  async onModuleInit() {
    // `_id` is the Lens user, so these two indexes make the link one-to-one in both directions.
    await this.links.createIndex({ zaloId: 1 }, { unique: true });
    await this.tickets.createIndex({ ticketHash: 1 }, { unique: true });
    await this.events.createIndex({ state: 1, dueAt: 1 });
    await this.events.createIndex({ zaloId: 1, state: 1, createdAt: 1 });
    await this.payloads.createIndex({ zaloId: 1 });
    await this.drafts.createIndex({ userId: 1, createdAt: -1 });
    await this.drafts.createIndex({ 'push.state': 1, createdAt: 1 });
    for (const collection of [this.tickets, this.events, this.payloads, this.drafts, this.limits, this.usage]) await (collection as mongo.Collection<any>).createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }
  /** Conflicts with a concurrent account deletion or lockout, so neither can be overtaken. False when the account is not active. */
  async holdUser(id: string, session: mongo.ClientSession): Promise<boolean> {
    if (!mongo.ObjectId.isValid(id)) return false;
    const held = await this.connection.db!.collection('users').updateOne({ _id: new mongo.ObjectId(id), status: 'active' }, { $inc: { cloudAdmissionRevision: 1 } }, { session });
    return held.matchedCount === 1;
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

  /** Zalo gives no remaining count, so the bot counts its own messages. A message of unknown outcome counts too. */
  async count(field: 'sent' | 'skipped', limit: number): Promise<void> {
    const day = vietnamDay(Date.now()), before = field === 'sent' ? await this.monthly(day) : 0;
    await this.usage.updateOne({ _id: `d:${day}` }, { $inc: { [field]: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + 100 * DAY) } }, { upsert: true });
    if (field === 'sent' && zaloLevel(before, limit, false) !== zaloLevel(before + 1, limit, false)) console.warn(`ZALO_BOT_QUOTA_LOW sent=${before + 1} limit=${limit}`);
  }
  private async monthly(day: string): Promise<number> {
    const rows = await this.usage.find({ _id: { $gte: `d:${day.slice(0, 7)}-01`, $lte: `d:${day.slice(0, 7)}-31` } }).toArray();
    return rows.reduce((sum, row) => sum + (row.sent ?? 0), 0);
  }
  async sawGroup(chat: string): Promise<void> { await this.usage.updateOne({ _id: `g:${chat}` }, { $set: { expiresAt: new Date(Date.now() + 30 * DAY) } }, { upsert: true }); }
  private async pausedUntil(): Promise<Date | null> { const row = await this.limits.findOne({ _id: QUOTA }); return row?.until && +row.until > Date.now() ? row.until : null; }
  async level(limit: number): Promise<ZaloLevel> { const [sent, paused] = await Promise.all([this.monthly(vietnamDay(Date.now())), this.pausedUntil()]); return zaloLevel(sent, limit, !!paused); }
  async repliesPaused(): Promise<boolean> { return !!await this.pausedUntil(); }
  /** Counts for the admin page. */
  async usageSummary(limits: { messages: number; users: number; groups: number }): Promise<ZaloUsageSummary> {
    const today = vietnamDay(Date.now()), month = today.slice(0, 7), now = new Date();
    const [rows, users, groups, paused] = await Promise.all([this.usage.find({ _id: /^d:/ }).sort({ _id: 1 }).toArray(), this.links.countDocuments(), this.usage.countDocuments({ _id: /^g:/, expiresAt: { $gt: now } }), this.pausedUntil()]);
    const days = new Map(rows.map(row => [row._id.slice(2), row])), current = rows.filter(row => row._id.startsWith(`d:${month}`)), total = (field: 'sent' | 'skipped') => current.reduce((sum, row) => sum + (row[field] ?? 0), 0);
    return { level: zaloLevel(total('sent'), limits.messages, !!paused), month, sent: total('sent'), skipped: total('skipped'), limit: limits.messages, observedSince: rows[0]?._id.slice(2) ?? null,
      days: Array.from({ length: 7 }, (_, index) => vietnamDay(Date.now() - (6 - index) * DAY)).filter(date => rows[0] && date >= rows[0]._id.slice(2)).map(date => ({ date, sent: days.get(date)?.sent ?? 0, skipped: days.get(date)?.skipped ?? 0 })),
      users, userLimit: limits.users, groups, groupLimit: limits.groups, retryAt: paused?.toISOString() ?? null };
  }
  /** After the plan was raised or the quota came back: the next reply tries again at once. */
  async retryReplies(): Promise<void> { await this.limits.updateOne({ _id: QUOTA }, { $set: { until: new Date(0) } }); }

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
