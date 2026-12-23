import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createHash, randomUUID } from 'node:crypto';
import { AiGateway } from '../ai/ai-gateway.service.js';
import { fold } from '../calendar/calendar-evidence.js';
import { ChatService } from '../chat/chat.service.js';
import { readChatConfig } from '../chat/chat.config.js';
import { FeatureFlagsService } from '../feature-flags/services/feature-flags.service.js';
import { ZaloBotConfig } from './zalo-bot.config.js';
import { describeShape, stripCommand, stripMention } from './zalo-bot.text.js';
import { ZaloBotTransport } from './zalo-bot.transport.js';
import { ZaloBotStore, released, removeZaloData, type ZaloEventKind } from './zalo-bot.store.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const ZALO_TICKET_MS = 10 * MINUTE;
/** Upper bound for keeping encrypted message content while it waits for processing. */
export const ZALO_PAYLOAD_MS = 15 * MINUTE;
export const ZALO_TOMBSTONE_MS = 3 * DAY;
export const ZALO_MAX_TEXT = 4000;
/** Version 2 says that a confirmed schedule is saved without opening the app. Every save still needs its own OK. */
export const ZALO_CONSENT = 2;
const YES = /^(?:ok(?: luu| nha| nhe| em| ban)?|oke|okay|okie|oki|dung|dung roi|dung vay|chuan|chuan roi|xac nhan|dong y|luu|luu di|luu lai|yes)$/;
/** A greeting gets fixed instructions: the AI would answer it as small talk, sometimes in English. */
const HELLO = /^(?:(?:hi+|hello|helo|hey|alo+|xin chao|chao)(?: (?:bot|ban|em|anh|chi|ad|ca nha))?|\/?start|\/?help|huong dan)$/;
const NO = /^(?:huy|huy lich|huy bo|bo|bo di|khong luu)$/;

export type ZaloInbound = { chatId: string; displayName: string | null; text?: string; group?: boolean };

@Injectable()
export class ZaloBotService {
  constructor(readonly config: ZaloBotConfig, readonly store: ZaloBotStore, private readonly transport: ZaloBotTransport, private readonly flags: FeatureFlagsService, private readonly modules: ModuleRef) {}

  /** The bot uses chat's own service, so chat's gates decide whether it can work at all. */
  chat(): ChatService | null { try { return this.modules.get(ChatService, { strict: false }); } catch { return null; } }
  async available(): Promise<boolean> {
    if (!this.config.ready() || !this.chat()) return false;
    try {
      const provider = this.modules.get(AiGateway, { strict: false }).providerInfo;
      return readChatConfig().privateDataProviders.includes(provider.id) && await this.flags.isEnabled('chat');
    } catch { return false; }
  }

  async status(userId: string) {
    const [available, link, pendingDrafts, repliesPaused] = await Promise.all([this.available(), this.store.links.findOne({ _id: userId }),
      this.store.drafts.countDocuments({ userId, expiresAt: { $gt: new Date() }, ...released() }, { limit: 50 }), this.store.repliesPaused()]);
    return { available, botUrl: available ? this.config.botUrl : null, link: link ? { displayName: link.displayName, linkedAt: link.linkedAt.toISOString() } : null, pendingDrafts, ...(available && repliesPaused ? { repliesPaused } : {}) };
  }
  /** The one-time link proves control of the Zalo account; the session proves the Lens account. */
  private async ticket(userId: string, body: unknown) {
    const ticket = (body as { ticket?: unknown } | null)?.ticket;
    if (!await this.available()) throw new ServiceUnavailableException({ code: 'ZALO_DISABLED' });
    if (await this.store.links.findOne({ _id: userId }, { projection: { _id: 1 } })) throw new ConflictException({ code: 'ZALO_ALREADY_LINKED' });
    if (await this.store.hit(`ticket:${userId}`, HOUR) > 30) throw new HttpException({ code: 'ZALO_RATE_LIMITED' }, HttpStatus.TOO_MANY_REQUESTS);
    const row = typeof ticket === 'string' && /^[a-f0-9]{32}$/.test(ticket) ? await this.store.tickets.findOne({ ticketHash: this.config.ticketHash(ticket), expiresAt: { $gt: new Date() } }) : null;
    if (!row) throw new NotFoundException({ code: 'ZALO_LINK_EXPIRED' });
    return row;
  }
  async previewLink(userId: string, body: unknown) { return { displayName: (await this.ticket(userId, body)).displayName }; }
  async link(userId: string, body: unknown): Promise<void> {
    const input = body as { consent?: unknown; disclosureVersion?: unknown } | null;
    if (input?.consent !== true || input.disclosureVersion !== ZALO_CONSENT) throw new BadRequestException({ code: 'ZALO_CONSENT_REQUIRED' });
    const row = await this.ticket(userId, body), now = new Date(), _id = createHash('sha256').update(`linked:${randomUUID()}`).digest('hex');
    const chatId = this.config.open<{ chatId: string }>(row.sealed, row.ticketHash)?.chatId;
    try {
      await this.store.connection.transaction(async session => {
        const used = await this.store.tickets.deleteOne({ _id: row._id, ticketHash: row.ticketHash, expiresAt: { $gt: new Date() } }, { session });
        if (!used.deletedCount || !await this.store.holdUser(userId, session)) throw new NotFoundException({ code: 'ZALO_LINK_EXPIRED' });
        await this.store.links.insertOne({ _id: userId, linkId: randomUUID(), zaloId: row._id, displayName: row.displayName, linkedAt: now, consentVersion: ZALO_CONSENT, consentAt: now, revision: 0 }, { session });
        if (!chatId) return;
        // The worker tells the Zalo account which Lens account it now belongs to.
        await this.store.events.insertOne({ _id, zaloId: row._id, kind: 'linked', state: 'pending', stage: 'work', createdAt: now, dueAt: now, expiresAt: new Date(+now + ZALO_TOMBSTONE_MS), attempts: 0, failures: 0 }, { session });
        await this.store.payloads.insertOne({ _id, zaloId: row._id, sealed: this.config.seal({ chatId, displayName: row.displayName } satisfies ZaloInbound, _id), expiresAt: new Date(+now + ZALO_PAYLOAD_MS) }, { session });
      });
    } catch (error: any) {
      // The unique indexes decide a race: one Zalo per Lens account and one Lens account per Zalo.
      if (error?.code !== 11000) throw error;
      throw new ConflictException({ code: await this.store.links.findOne({ _id: userId }, { projection: { _id: 1 } }) ? 'ZALO_ALREADY_LINKED' : 'ZALO_ACCOUNT_TAKEN' });
    }
  }
  /** Always possible, even when the bot is switched off. */
  async unlink(userId: string) { await this.store.connection.transaction(async session => { await removeZaloData(this.store.connection, userId, session); }); }
  async listDrafts(userId: string) {
    const rows = await this.store.drafts.find({ userId, expiresAt: { $gt: new Date() }, ...released() }).sort({ createdAt: -1, _id: 1 }).limit(50).toArray();
    return { items: rows.map(row => ({ id: row._id, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), draft: row.draft, ...(row.sharedBy ? { sharedBy: row.sharedBy } : {}), ...(row.approved ? { approved: true } : {}), ...(row.warnings?.length ? { warnings: row.warnings } : {}) })) };
  }
  async deleteDraft(userId: string, id: string) { await this.store.drafts.deleteOne({ _id: String(id).slice(0, 100), userId }); }

  /**
   * Stores one authenticated update for the worker. Anything unusable is accepted and ignored: Zalo's own
   * test request has no message, and an error would only make Zalo send it again.
   */
  async receive(raw: unknown): Promise<void> {
    const update = raw as any, message = update?.message;
    if (this.config.shapeLog()) await this.logShape(update).catch(() => undefined);
    const id = (value: unknown): value is string => typeof value === 'string' && /^[\x21-\x7e]{1,128}$/.test(value);
    if (!message || typeof message !== 'object' || typeof update.event_name !== 'string' || !/^message\.[a-z]{1,20}\.received$/.test(update.event_name) ||
      !id(message.message_id) || !id(message.from?.id) || !id(message.chat?.id) || message.from.is_bot === true || !['PRIVATE', 'GROUP'].includes(message.chat.chat_type)) return;
    const group = message.chat.chat_type === 'GROUP', zaloId: string = message.from.id, now = new Date();
    const read = (value: unknown) => typeof value === 'string' ? value.normalize('NFC').replace(/\0/g, '').trim() : '';
    // Older than the replay record: it can no longer be recognised as a duplicate.
    // The unit is undocumented: a value below 1e12 can only be seconds.
    const sentAt = typeof message.date === 'number' ? message.date < 1e12 ? message.date * 1000 : message.date : null;
    if (sentAt !== null && sentAt < Date.now() - ZALO_TOMBSTONE_MS + HOUR) return;
    const _id = createHash('sha256').update(JSON.stringify([message.chat.id, message.message_id])).digest('hex');
    const name = typeof message.from.display_name === 'string' ? message.from.display_name.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 80) : '';
    const inbound: ZaloInbound = { chatId: message.chat.id, displayName: name || null, ...(group ? { group } : {}) };
    let kind: ZaloEventKind = 'media';
    if (update.event_name === 'message.text.received' && typeof message.text === 'string') {
      const { text, command } = stripCommand(group ? stripMention(read(message.text), await this.transport.names()) : read(message.text));
      // After /lich everything is schedule text, so it can never unlink.
      const plain = command ? '' : fold(text).replace(/\s+/g, ' ').replace(/[.!]+$/, '').trim();
      const account = YES.test(plain) ? 'confirm' : NO.test(plain) ? 'undo' : plain === 'huy lien ket' || plain === 'huy ket noi' ? 'cancel' : null;
      // Unlinking belongs to the private chat; in a group people only answer about their own schedule there.
      if (group && account === 'cancel') return;
      if (!text || HELLO.test(plain)) kind = 'usage';
      else if (account) {
        kind = account;
        // "Đúng" can also answer a question the bot asked about the schedule.
        if (account === 'confirm' && await this.store.links.findOne({ zaloId }, { projection: { _id: 1 } })) inbound.text = text;
      }
      else if (text.length > ZALO_MAX_TEXT) kind = 'too-long';
      else {
        kind = 'text';
        // Text from strangers is not needed for the linking instructions, so it is never stored.
        if (await this.store.links.findOne({ zaloId }, { projection: { _id: 1 } })) inbound.text = text;
      }
    }
    if (await this.store.events.findOne({ _id }, { projection: { _id: 1 } }) || await this.store.hit(`in:${zaloId}`, 10 * MINUTE) > 40) return;
    try {
      await this.store.connection.transaction(async session => {
        await this.store.events.insertOne({ _id, zaloId, kind, state: 'pending', stage: 'work', createdAt: now, dueAt: now, expiresAt: new Date(+now + ZALO_TOMBSTONE_MS), attempts: 0, failures: 0 }, { session });
        await this.store.payloads.insertOne({ _id, zaloId, sealed: this.config.seal(inbound, _id), expiresAt: new Date(+now + ZALO_PAYLOAD_MS) }, { session });
      });
    } catch (error: any) { if (error?.code !== 11000) throw error; }
  }
  /** Development aid for undocumented fields. Names and types only. */
  private async logShape(update: any) {
    const from = update?.message?.from?.id, type = update?.message?.chat?.chat_type, text = update?.message?.text;
    const linked = typeof from === 'string' && !!await this.store.links.findOne({ zaloId: from }, { projection: { _id: 1 } });
    console.warn(`ZALO_BOT_SHAPE ${JSON.stringify({ chatType: ['PRIVATE', 'GROUP'].includes(type) ? type : 'OTHER', startsWithAt: typeof text === 'string' && text.trimStart().startsWith('@'), linked, shape: describeShape(update) })}`);
  }
}
