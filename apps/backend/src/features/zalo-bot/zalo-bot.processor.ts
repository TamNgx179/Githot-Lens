import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { mongo } from 'mongoose';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Principal } from '../auth/security/session.service.js';
import { scheduleWarnings } from '../calendar/calendar-evidence.js';
import { validCalendarDate } from '../calendar/calendar-options.js';
import { CalendarService } from '../calendar/calendar.service.js';
import type { WorkerTask } from '../calendar/worker-task.js';
import { CALENDAR_DRAFT_TOOL } from '../chat/chat-tools.js';
import type { User } from '../users/schemas/user.schema.js';
import { ZaloBotConfig } from './zalo-bot.config.js';
import { ZALO_TICKET_MS, ZaloBotService, type ZaloInbound } from './zalo-bot.service.js';
import { ZaloBotStore, removeZaloData, type ZaloDraft, type ZaloDraftContent, type ZaloEvent, type ZaloLink } from './zalo-bot.store.js';
import { ZaloBotTransport } from './zalo-bot.transport.js';
import { ZALO_LINK_PAGE } from './zalo-link.page.js';
import { findEmails, withoutEmails } from './zalo-bot.text.js';
import { ZaloCalendarSaver } from './zalo-calendar.saver.js';
import { draftReply, savedReply, groupDraftReply, groupName, maskEmail, REPLY } from './zalo-bot.replies.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const ZALO_DRAFT_MS = 7 * DAY;
export const ZALO_FOLLOW_UP_MS = 10 * MINUTE;
export const ZALO_UNDO_MS = HOUR;
export const ZALO_LIMITS = { aiPerMinute: 6, aiPerDay: 40, repliesPerHour: 40, strangerRepliesPerHour: 5, sharesPerDay: 40, receivedPerDay: 20, drafts: 50, groupRepliesPerDay: 30, groupHintsPerDay: 6 } as const;
const RETRY_MS = [20_000, 60_000] as const;
const RETRYABLE = new Set(['RATE_LIMITED', 'TIMEOUT', 'UNAVAILABLE', 'COOLDOWN', 'PROVIDER_COOLDOWN', 'CHAT_BUSY']);
const LIMITED = new Set(['BUDGET_EXCEEDED', 'QUOTA_EXHAUSTED', 'PROVIDER_QUOTA_EXHAUSTED', 'CHAT_RATE_LIMITED', 'CHAT_DAILY_LIMIT']);
const LEASE_MS = 120_000;

class RetryLater extends Error {}
class Fenced extends Error {}
/** Applies the reply limits. In a group the second text is used, by default a neutral one without account details. */
type Say = (reply: string, inGroup?: string) => Promise<string | null>;
type Outcome = { reply: string | null; write?: (session: mongo.ClientSession) => Promise<void> };
/** One open question per linked user and chat, so "9h" can complete the previous message. */
type FollowUp = { linkId: string; text: string; question: string };
/** The events of the last message in one chat, so HUY can remove them for a while. */
type LastSaved = { linkId: string; ids: string[] };

/** Runs in the worker only. Mongo is the durable queue; Redis carries event ids, never content. */
@Injectable()
export class ZaloBotProcessor implements OnModuleInit, WorkerTask {
  readonly name = 'zalo.message';
  private readonly users: mongo.Collection<User & { _id: mongo.ObjectId }>;
  constructor(private readonly config: ZaloBotConfig, private readonly store: ZaloBotStore, private readonly bot: ZaloBotService,
    private readonly transport: ZaloBotTransport, private readonly calendar: CalendarService, private readonly saver: ZaloCalendarSaver) {
    this.users = store.connection.db!.collection('users');
  }
  onModuleInit() { this.calendar.workerTasks.push(this); }

  async dispatch(queue: Queue) {
    if (!this.config.ready()) return;
    const now = new Date();
    const rows = await this.store.events.find({ state: 'pending', dueAt: { $lte: now }, $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] })
      .sort({ dueAt: 1 }).limit(200).toArray();
    let added = 0;
    for (const row of rows) {
      if (added >= 5) break;
      if (await this.blocked(row)) continue;
      await queue.add(this.name, { id: row._id }, { priority: 2, jobId: `zalo-${row._id}`, attempts: 1, removeOnComplete: true, removeOnFail: true }); added++;
    }
  }
  /** Messages of one Zalo account run strictly in order: a question before its answer. */
  private async blocked(event: ZaloEvent) {
    return !!await this.store.events.findOne({ zaloId: event.zaloId, state: 'pending', _id: { $ne: event._id },
      $or: [{ createdAt: { $lt: event.createdAt } }, { createdAt: event.createdAt, _id: { $lt: event._id } }] }, { projection: { _id: 1 } });
  }

  async process(id: string, assertOwner: () => Promise<void>) {
    if (!this.config.ready()) return;
    await assertOwner();
    const candidate = await this.store.events.findOne({ _id: id, state: 'pending' });
    if (!candidate || await this.blocked(candidate)) return;
    const lease = randomUUID(), now = new Date();
    const event = await this.store.events.findOneAndUpdate({ _id: id, state: 'pending', dueAt: { $lte: now }, $or: [{ leaseUntil: { $exists: false } }, { leaseUntil: { $lte: now } }] },
      { $set: { lease, leaseUntil: new Date(+now + LEASE_MS) }, $inc: { attempts: 1 } }, { returnDocument: 'after' });
    if (!event) return;
    const live = () => ({ _id: id, state: 'pending' as const, lease, leaseUntil: { $gt: new Date() } });
    const finish = () => this.store.connection.transaction(async session => {
      const done = await this.store.events.updateOne(live(), { $set: { state: 'done' }, $unset: { zaloId: '', lease: '', leaseUntil: '', sending: '' } }, { session });
      if (done.matchedCount) await this.store.payloads.deleteOne({ _id: id }, { session });
    });
    try {
      const payload = await this.store.payloads.findOne({ _id: id, expiresAt: { $gt: now } });
      // Expired or unreadable content, or a message that keeps crashing the worker: stop without guessing.
      if (!payload || event.attempts > 8) return await finish();
      let chatId: string, reply: string | null;
      if (event.stage === 'work') {
        const inbound = this.config.open<ZaloInbound>(payload.sealed, id);
        if (!inbound) return await finish();
        const outcome = await this.work(event, inbound, assertOwner);
        chatId = inbound.chatId; reply = outcome.reply;
        await this.store.connection.transaction(async session => {
          // The lease and the business change commit together, so a rerun never repeats the change.
          const held = await this.store.events.updateOne(live(), { $set: { stage: 'reply' } }, { session });
          if (!held.matchedCount) throw new Fenced();
          await outcome.write?.(session);
          await this.store.payloads.updateOne({ _id: id }, { $set: { sealed: this.config.seal({ chatId, reply }, id) } }, { session });
        });
      } else {
        const saved = this.config.open<{ chatId: string; reply: string | null }>(payload.sealed, id);
        // A crash during sending leaves delivery unknown; a duplicate message is worse than a missing one.
        if (!saved || event.sending) return await finish();
        chatId = saved.chatId; reply = saved.reply;
      }
      if (reply) {
        await assertOwner();
        const claimed = await this.store.events.updateOne(live(), { $set: { sending: true } });
        if (!claimed.matchedCount) return;
        const quota = await this.store.quotaState();
        // Monthly limit reached: the work above is already saved, only the reply is skipped.
        if (quota === 'paused') return await finish();
        const delivery = await this.transport.send(chatId, reply);
        if (delivery === 'quota') await this.store.pauseReplies();
        else if (delivery === 'sent' && quota === 'probe') await this.store.resumeReplies();
        if (delivery === 'retry') {
          await this.store.events.updateOne(live(), { $unset: { sending: '' } });
          throw new RetryLater();
        }
      }
      await finish();
    } catch (error) {
      if (error instanceof Fenced) return;
      // Counts and codes only; provider errors and content are never logged or stored.
      const failures = event.failures + 1, wait = RETRY_MS[failures - 1];
      if (wait === undefined) await finish().catch(() => undefined);
      else await this.store.events.updateOne(live(), { $set: { dueAt: new Date(Date.now() + wait), failures }, $unset: { lease: '', leaseUntil: '' } }).catch(() => undefined);
    }
  }

  private async limitedReply(key: string, limit: number, reply: string, windowMs = HOUR): Promise<string | null> {
    return await this.store.hit(key, windowMs) <= limit ? reply : null;
  }

  private async work(event: ZaloEvent, inbound: ZaloInbound, assertOwner: () => Promise<void>): Promise<Outcome> {
    const link = await this.store.links.findOne({ zaloId: event.zaloId });
    if (inbound.group && !link) return this.groupNotice(event, inbound);
    if (!link) return this.stranger(event, inbound);
    // Disabled or deleting accounts are silent: no AI, no draft, no reply.
    const user = await this.user(link._id);
    if (!user) return { reply: null };
    const say: Say = async (reply, inGroup = REPLY.groupFailed) => {
      const allowed = await this.limitedReply(`reply:${event.zaloId}`, ZALO_LIMITS.repliesPerHour, inbound.group ? inGroup : reply);
      return allowed && inbound.group ? this.limitedReply(`group:${chatKey(inbound.chatId)}`, ZALO_LIMITS.groupRepliesPerDay, allowed, DAY) : allowed;
    };
    switch (event.kind) {
      case 'linked': return { reply: await say(REPLY.linked(maskEmail(user.normalizedEmail))) };
      case 'cancel': return { reply: await say(REPLY.unlinked), write: async session => { await removeZaloData(this.store.connection, link._id, session, event._id); } };
      case 'undo': return this.undo(event, inbound, link, say, assertOwner);
      case 'media': return { reply: await say(REPLY.media, REPLY.groupMedia) };
      case 'too-long': return { reply: await say(REPLY.tooLong, REPLY.tooLong) };
      case 'confirm': return { reply: null };
      case 'usage': return { reply: await say(REPLY.usage, REPLY.usage) };
      case 'text': return inbound.text ? this.draft(event, inbound, inbound.text, link, say, assertOwner) : { reply: await say(REPLY.resend, REPLY.usage) };
    }
  }

  /** Not linked. Rare per person and per group, so a group cannot use up the bot's monthly messages. */
  private async groupNotice(event: ZaloEvent, inbound: ZaloInbound): Promise<Outcome> {
    const chat = chatKey(inbound.chatId), reply = await this.limitedReply(`group-hello:${event.zaloId}`, 1, REPLY.groupHowToLink);
    const hint = reply && await this.limitedReply(`group-hint:${chat}`, ZALO_LIMITS.groupHintsPerDay, reply, DAY);
    return { reply: hint && await this.limitedReply(`group:${chat}`, ZALO_LIMITS.groupRepliesPerDay, hint, DAY) };
  }

  private user(id: string) {
    return mongo.ObjectId.isValid(id) ? this.users.findOne({ _id: new mongo.ObjectId(id), status: 'active' }, { projection: { normalizedEmail: 1 } }) : Promise.resolve(null);
  }
  private async holdUser(id: string, session: mongo.ClientSession) {
    if (!await this.store.holdUser(id, session)) throw new Fenced();
  }

  /** Not linked yet: any private message gets a one-time link, never the AI. */
  private async stranger(event: ZaloEvent, inbound: ZaloInbound): Promise<Outcome> {
    const { zaloId } = event, ticket = randomBytes(16).toString('hex'), ticketHash = this.config.ticketHash(ticket);
    if (!await this.bot.available()) return { reply: await this.limitedReply(`hello:${zaloId}`, 1, REPLY.unavailable) };
    const reply = await this.limitedReply(`hello:${zaloId}`, ZALO_LIMITS.strangerRepliesPerHour, REPLY.link(`${ZALO_LINK_PAGE}#${ticket}`));
    return { reply, ...(reply ? { write: async (session: mongo.ClientSession) => {
      await this.store.tickets.replaceOne({ _id: zaloId }, { ticketHash, displayName: inbound.displayName, sealed: this.config.seal({ chatId: inbound.chatId }, ticketHash), expiresAt: new Date(Date.now() + ZALO_TICKET_MS) }, { upsert: true, session });
    } } : {}) };
  }

  private async undo(event: ZaloEvent, inbound: ZaloInbound, link: ZaloLink, say: Say, assertOwner: () => Promise<void>): Promise<Outcome> {
    const _id = `undo:${link._id}:${chatKey(inbound.chatId)}`, row = await this.store.payloads.findOne({ _id, zaloId: event.zaloId, expiresAt: { $gt: new Date() } });
    const last = row ? this.config.open<LastSaved>(row.sealed, _id) : null;
    if (last?.linkId !== link.linkId) return { reply: inbound.group ? null : await say(REPLY.nothingToUndo) };
    await assertOwner();
    const { left } = await this.saver.undo(link._id, last.ids), reply = left ? REPLY.notUndone : REPLY.undone;
    return { reply: await say(reply, reply), write: async session => { if (!left) await this.store.payloads.deleteOne({ _id }, { session }); } };
  }

  /** Lens accounts for the addresses in a group message. Only a confirmed address counts, so nobody can receive drafts by registering someone else's. */
  private async receivers(emails: string[], senderId: string): Promise<string[]> {
    const users = await this.users.find({ normalizedEmail: { $in: emails }, status: 'active', emailVerified: true }, { projection: { _id: 1 } }).toArray(), found: string[] = [];
    for (const id of users.map(user => user._id.toHexString()).filter(id => id !== senderId)) {
      if (await this.store.hit(`share:${senderId}`, DAY) > ZALO_LIMITS.sharesPerDay) break;
      if (await this.store.hit(`receive:${id}`, DAY) > ZALO_LIMITS.receivedPerDay || await this.store.drafts.countDocuments({ userId: id, expiresAt: { $gt: new Date() } }, { limit: ZALO_LIMITS.drafts }) >= ZALO_LIMITS.drafts) continue;
      found.push(id);
    }
    return found;
  }

  private async draft(event: ZaloEvent, inbound: ZaloInbound, text: string, link: ZaloLink, say: Say, assertOwner: () => Promise<void>): Promise<Outcome> {
    const chat = this.bot.chat();
    if (!chat || !await this.bot.available()) return { reply: await say(REPLY.unavailable) };
    if (await this.store.drafts.countDocuments({ userId: link._id, expiresAt: { $gt: new Date() } }, { limit: ZALO_LIMITS.drafts }) >= ZALO_LIMITS.drafts) return { reply: await say(REPLY.tooManyDrafts) };
    if (await this.store.hit(`ai-minute:${link._id}`, MINUTE) > ZALO_LIMITS.aiPerMinute || await this.store.hit(`ai-day:${link._id}`, DAY) > ZALO_LIMITS.aiPerDay)
      return { reply: await this.store.hit(`busy:${link._id}`, HOUR) <= 2 ? await say(REPLY.limited) : null };
    // Keyed by chat: a private question can never be continued or shown in a group.
    const followId = `follow:${link._id}:${chatKey(inbound.chatId)}`, row = await this.store.payloads.findOne({ _id: followId, expiresAt: { $gt: new Date() } });
    const saved = row ? this.config.open<FollowUp>(row.sealed, followId) : null, previous = saved?.linkId === link.linkId ? saved : null;
    const prompt = inbound.group ? withoutEmails(text) : text;
    if (!prompt && !previous) return { reply: await say(REPLY.usage, REPLY.usage) };
    const history = previous ? [{ role: 'user' as const, text: inbound.group ? withoutEmails(previous.text) : previous.text }, { role: 'assistant' as const, text: previous.question }] : undefined;

    let answer = '', failure: string | null = null; const proposals: Record<string, unknown>[] = [];
    const now = new Date();
    try {
      await assertOwner();
      const session = await chat.open({ userId: link._id, sessionId: `zalo:${link.linkId}` } as Principal, {
        requestId: `${event._id.slice(0, 48)}-${event.attempts}`, conversationId: `zalo-${link.linkId}`, prompt: prompt || '.', history,
        // Consent was given in the app when the accounts were connected. No backup provider was named, so none is used.
        consent: { id: link.linkId, disclosureVersion: `zalo-bot-v${link.consentVersion}`, dataClass: 'private' },
      }, AbortSignal.timeout(75_000));
      for await (const frame of session.events()) {
        if (frame.type === 'delta') answer = (answer + frame.text).slice(0, 2000);
        else if (frame.type === 'tool_call' && frame.name === CALENDAR_DRAFT_TOOL.name) proposals.push(frame.arguments);
        else if (frame.type === 'error') failure = frame.code;
        else if (frame.type === 'complete') failure = '';
      }
      // An aborted stream ends without a terminal frame.
      failure ??= 'TIMEOUT';
    } catch (error) {
      failure = error instanceof HttpException ? String((error.getResponse() as { code?: unknown }).code) : 'UNAVAILABLE';
    }
    if (failure) {
      if (RETRYABLE.has(failure) && event.failures < RETRY_MS.length) throw new RetryLater();
      return { reply: await (failure === 'TOO_MANY_TOOL_CALLS' ? say(REPLY.tooManyEvents, REPLY.tooManyEvents) : say(LIMITED.has(failure) ? REPLY.limited : REPLY.aiFailed)) };
    }
    const forget = async (session: mongo.ClientSession) => {
      const held = await this.store.links.updateOne({ _id: link._id, linkId: link.linkId, zaloId: event.zaloId }, { $inc: { revision: 1 } }, { session });
      if (!held.matchedCount) throw new Fenced();
      await this.holdUser(link._id, session);
      await this.store.payloads.deleteOne({ _id: followId }, { session });
    };
    const said = previous ? `${previous.text}\n${text}` : text;
    const drafts = proposals.map(cleanDraft).filter((draft): draft is ZaloDraftContent => !!draft).map((draft, index): ZaloDraft => {
      const warnings = scheduleWarnings({ date: draft.date, endDate: draft.endDate ?? null, start: draft.start ?? null, end: draft.end ?? null, allDay: draft.allDay === true }, said, said, now.toISOString(), draft.recurrence);
      return { _id: createHash('sha256').update(`${event._id}:${index}`).digest('hex').slice(0, 32), userId: link._id, draft, ...(warnings.length ? { warnings } : {}), createdAt: now, expiresAt: new Date(+now + ZALO_DRAFT_MS) };
    });
    // The link may have been removed while the AI was working.
    const results = drafts.length && await this.store.links.findOne({ _id: link._id, linkId: link.linkId }, { projection: { _id: 1 } }) ? await this.saver.save(link, drafts, now) : new Map<string, string>();
    const confirmed = drafts.filter(row => results.get(row._id) === 'saved'), pending = drafts.filter(row => results.get(row._id) === 'pending'), waiting = drafts.filter(row => !confirmed.includes(row) && !pending.includes(row));
    const all = [...confirmed, ...pending], undoId = `undo:${link._id}:${chatKey(inbound.chatId)}`;
    // One notification per message, however many events it held.
    const announce = (rows: ZaloDraft[]): ZaloDraft[] => rows.map((row, index) => index ? row : { ...row, push: { state: 'pending', count: rows.length, attempts: 0, at: now } });
    const emails = inbound.group && drafts.length ? findEmails(said) : [], receivers = emails.length ? await this.receivers(emails, link._id) : [];
    // The group is told the same thing whether or not an address has an account.
    if (drafts.length) return { reply: await say(all.length ? savedReply(confirmed, pending, waiting) : draftReply(drafts), groupDraftReply(waiting, inbound.displayName, emails.length > 0, all, pending.length > 0)), write: async session => {
      await forget(session); if (waiting.length) await this.store.drafts.insertMany(announce(waiting), { session });
      await this.store.payloads.deleteOne({ _id: undoId }, { session });
      if (all.length) await this.store.payloads.insertOne({ _id: undoId, zaloId: event.zaloId, sealed: this.config.seal({ linkId: link.linkId, ids: all.map(row => row._id) } satisfies LastSaved, undoId), expiresAt: new Date(Date.now() + ZALO_UNDO_MS) }, { session });
      for (const userId of receivers) if (await this.store.holdUser(userId, session)) await this.store.drafts.insertMany(announce(drafts).map(row => ({ ...row, userId, sharedBy: inbound.displayName ?? 'Zalo',
        _id: createHash('sha256').update(`${row._id}:${userId}`).digest('hex').slice(0, 32) })), { session });
    } };
    // One short question at most; general chat answers are not forwarded.
    const question = answer.replace(/\s+/g, ' ').trim();
    if (!previous && question.includes('?') && question.length <= 300) return { reply: await say(question, `${inbound.displayName ? `${groupName(inbound.displayName)}: ` : ''}${question}`), write: async session => {
      await forget(session);
      await this.store.payloads.insertOne({ _id: followId, zaloId: event.zaloId, sealed: this.config.seal({ linkId: link.linkId, text, question } satisfies FollowUp, followId),
        expiresAt: new Date(Date.now() + ZALO_FOLLOW_UP_MS) }, { session });
    } };
    return { reply: await say(REPLY.needDetails, REPLY.needDetails), write: forget };
  }
}

/** Chat ids are only stored hashed outside the encrypted payload. */
const chatKey = (chatId: string) => createHash('sha256').update(chatId).digest('hex').slice(0, 24);

/** Copies only contract fields with valid values. `destination` is chosen later in Lens. */
export function cleanDraft(input: Record<string, unknown>): ZaloDraftContent | null {
  const title = typeof input.title === 'string' ? input.title.replace(/[\s\p{Cc}]+/gu, ' ').trim() : '', time = (value: unknown) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (!title || title.length > 120 || !validCalendarDate(input.date) || input.date < '2026-01-01' || input.date > '2100-12-31') return null;
  const allDay = input.allDay === true;
  return { title, date: input.date, ...(!allDay && time(input.start) ? { start: input.start as string } : {}), ...(!allDay && time(input.end) ? { end: input.end as string } : {}),
    ...(validCalendarDate(input.endDate) && input.endDate >= input.date ? { endDate: input.endDate } : {}), ...(allDay ? { allDay } : {}),
    ...(typeof input.location === 'string' ? { location: input.location } : {}), ...(input.recurrence ? { recurrence: input.recurrence as ZaloDraftContent['recurrence'] } : {}),
    ...(input.recurrenceNeedsReview === true ? { recurrenceNeedsReview: true } : {}) };
}
