import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createHash, randomInt } from 'node:crypto';
import { AiGateway } from '../ai/ai-gateway.service.js';
import { fold } from '../calendar/calendar-evidence.js';
import { ChatService } from '../chat/chat.service.js';
import { readChatConfig } from '../chat/chat.config.js';
import { FeatureFlagsService } from '../feature-flags/services/feature-flags.service.js';
import { ZaloBotConfig } from './zalo-bot.config.js';
import { CODE_ALPHABET, describeShape, possibleCodes, stripCommand, stripMention, wholeCode } from './zalo-bot.text.js';
import { ZaloBotTransport } from './zalo-bot.transport.js';
import { ZaloBotStore, removeZaloData, type ZaloEventKind } from './zalo-bot.store.js';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const ZALO_CODE_MS = 10 * MINUTE;
/** Upper bound for keeping encrypted message content while it waits for processing. */
export const ZALO_PAYLOAD_MS = 15 * MINUTE;
export const ZALO_TOMBSTONE_MS = 3 * DAY;
export const ZALO_MAX_TEXT = 4000;

export type ZaloInbound = { chatId: string; displayName: string | null; text?: string; codeHash?: string; group?: boolean };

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
    const [available, link, pendingDrafts] = await Promise.all([this.available(), this.store.links.findOne({ _id: userId }),
      this.store.drafts.countDocuments({ userId, expiresAt: { $gt: new Date() } }, { limit: 50 })]);
    return { available, botUrl: available ? this.config.botUrl : null, link: link ? { displayName: link.displayName, linkedAt: link.linkedAt.toISOString() } : null, pendingDrafts };
  }
  async createCode(userId: string, body: unknown) {
    const input = body as { consent?: unknown; disclosureVersion?: unknown } | null;
    if (input?.consent !== true || input.disclosureVersion !== 1) throw new BadRequestException({ code: 'ZALO_CONSENT_REQUIRED' });
    if (!await this.available()) throw new ServiceUnavailableException({ code: 'ZALO_DISABLED' });
    if (await this.store.links.findOne({ _id: userId })) throw new ConflictException({ code: 'ZALO_ALREADY_LINKED' });
    if (await this.store.hit(`issue:${userId}`, HOUR) > 20) throw new HttpException({ code: 'ZALO_RATE_LIMITED' }, HttpStatus.TOO_MANY_REQUESTS);
    let code: string;
    // A digit and a letter keep codes distinguishable from ordinary eight-letter words.
    do code = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join(''); while (!/\d/.test(code) || !/[A-Z]/.test(code));
    const createdAt = new Date(), expiresAt = new Date(+createdAt + ZALO_CODE_MS);
    await this.store.codes.replaceOne({ _id: userId }, { codeHash: this.config.codeHash(code), createdAt, expiresAt, consentVersion: 1 }, { upsert: true });
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expiresAt: expiresAt.toISOString(), botUrl: this.config.botUrl };
  }
  /** Always possible, even when the bot is switched off. */
  async unlink(userId: string) { await this.store.connection.transaction(async session => { await removeZaloData(this.store.connection, userId, session); }); }
  async listDrafts(userId: string) {
    const rows = await this.store.drafts.find({ userId, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1, _id: 1 }).limit(50).toArray();
    return { items: rows.map(row => ({ id: row._id, createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), draft: row.draft, ...(row.warnings?.length ? { warnings: row.warnings } : {}) })) };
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
    // Everyone in the group could use this code now. Done first, before any limit or age check can skip it.
    const leaked = group ? possibleCodes(`${read(message.text)}\n${read(message.caption)}`).map(code => this.config.codeHash(code)) : [];
    const revoked = leaked.length ? (await this.store.codes.deleteMany({ codeHash: { $in: leaked } })).deletedCount > 0 : false;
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
      // After /lich everything is schedule text, so it can never link or unlink.
      const plain = command ? '' : fold(text).replace(/\s+/g, ' ').replace(/[.!]+$/, '').trim(), code = command ? null : wholeCode(text);
      const account = plain === 'ok' ? 'confirm' : plain === 'huy' || plain === 'huy lien ket' ? 'cancel' : null;
      // Linking and unlinking belong to the private chat.
      if (group && account && !revoked) return;
      if (revoked || code) { kind = 'code'; if (code) inbound.codeHash = this.config.codeHash(code); }
      else if (!text) kind = 'usage';
      else if (account) kind = account;
      else if (text.length > ZALO_MAX_TEXT) kind = 'too-long';
      else {
        kind = 'text';
        // Text from strangers is not needed for the linking instructions, so it is never stored.
        if (await this.store.links.findOne({ zaloId }, { projection: { _id: 1 } })) inbound.text = text;
      }
    } else if (revoked) kind = 'code';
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
