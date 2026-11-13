import { Controller, Headers, HttpCode, Injectable, NotFoundException, Post, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { CalendarChannel, CalendarConnection } from './calendar.persistence.js';
import { CalendarService } from './calendar.service.js';
import { CalendarFailure } from './calendar.policy.js';

@Injectable()
export class CalendarWebhook {
  constructor(@InjectModel('CalendarChannel') readonly channels: Model<CalendarChannel>, readonly calendar: CalendarService) {}
  async watch(c: CalendarConnection, call: (path: string, method: string, body: object) => Promise<any>, assertOwner?: () => Promise<void>) {
    if (!this.calendar.config.webhookUrl) return;
    const connection = () => ({ userId: c.userId, generation: c.generation, calendarId: c.calendarId, status: 'connected',
      ...(c.lease ? { lease: c.lease, leaseUntil: { $gt: new Date() } } : {}) });
    const id = randomUUID(), token = randomBytes(32).toString('base64url');
    // Save pending binding before watch: Google can send initial sync before HTTP response arrives.
    await assertOwner?.();
    await this.calendar.db.transaction(async session => {
      const live = await this.calendar.connections.updateOne(connection(), { $inc: { generation: 0 } }, { session });
      if (!live.matchedCount) throw new CalendarFailure('CONNECTION_CHANGED');
      await this.channels.create([{ _id: id, userId: c.userId, generation: c.generation, calendarId: c.calendarId,
        tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 86400000), active: true }], { session });
    });
    try {
      const channel = await call(`calendars/${encodeURIComponent(c.calendarId!)}/events/watch`, 'POST',
        { id, type: 'web_hook', address: this.calendar.config.webhookUrl, token, expiration: String(Date.now() + 86400000) });
      const expiration = typeof channel?.expiration === 'string' && /^\d{1,16}$/.test(channel.expiration) ? Number(channel.expiration)
        : typeof channel?.expiration === 'number' ? channel.expiration : NaN;
      const now = Date.now();
      if (typeof channel?.resourceId !== 'string' || !channel.resourceId.trim() || channel.resourceId.length > 1024 || /[\u0000-\u001f\u007f]/.test(channel.resourceId) ||
        !Number.isSafeInteger(expiration) || !Number.isFinite(new Date(expiration).getTime()) || expiration <= now)
        throw new CalendarFailure('PROVIDER_INVALID');
      // Very short provider lifetimes must not schedule renewal after expiration.
      const renewAt = Math.max(now, Math.min(expiration - 1,
        Math.max(now + Math.min(60000, Math.floor((expiration - now) / 2)), expiration - 3600000)));
      await assertOwner?.();
      await this.calendar.db.transaction(async session => {
        if (expiration <= Date.now()) throw new CalendarFailure('PROVIDER_INVALID');
        const live = await this.calendar.connections.updateOne(connection(), { $set: { watchDueAt: new Date(renewAt) } }, { session });
        if (!live.matchedCount) throw new CalendarFailure('CONNECTION_CHANGED');
        const result = await this.channels.updateOne({ _id: id, active: true, expiresAt: { $gt: new Date() },
          $or: [{ resourceId: { $exists: false } }, { resourceId: channel.resourceId }] },
          { $set: { resourceId: channel.resourceId, expiresAt: new Date(expiration) } }, { session });
        if (!result.matchedCount) throw new CalendarFailure('CHANNEL_BINDING_INVALID');
      });
      // Keep old channel until new one bound. Stop provider channels best effort, never delete events.
      const old = await this.channels.find({ userId: c.userId, generation: c.generation, active: true, _id: { $ne: id }, resourceId: { $exists: true } }).lean();
      for (const record of old) {
        await assertOwner?.();
        if (!await this.calendar.connections.exists(connection())) throw new CalendarFailure('CONNECTION_CHANGED');
        try { await call('channels/stop', 'POST', { id: record._id, resourceId: record.resourceId }); await this.channels.updateOne({ _id: record._id }, { $set: { active: false } }); }
        catch { /* Expiration plus reconciliation covers failed stop; no event content in webhook. */ }
      }
    } catch (error) { await this.channels.updateOne({ _id: id }, { $set: { active: false } }); throw error; }
  }
  async receive(headers: Record<string, string | string[] | undefined>) {
    if (!this.calendar.config.ready() || !this.calendar.config.webhookUrl) throw new NotFoundException();
    const take = (name: string) => typeof headers[name] === 'string' && headers[name]!.length <= 1024 ? headers[name] as string : '';
    const id = take('x-goog-channel-id'), token = take('x-goog-channel-token'), resourceId = take('x-goog-resource-id'), state = take('x-goog-resource-state');
    if (!id || !token || !resourceId || !['sync', 'exists', 'not_exists'].includes(state)) throw new NotFoundException();
    const channel = await this.channels.findOne({ _id: id, active: true, expiresAt: { $gt: new Date() } }).select('+tokenHash');
    const hash = createHash('sha256').update(token).digest('hex');
    if (!channel || !timingSafeEqual(Buffer.from(hash), Buffer.from(channel.tokenHash)) || (channel.resourceId && channel.resourceId !== resourceId)) throw new NotFoundException();
    await this.calendar.db.transaction(async session => {
      const bound = await this.channels.updateOne({ _id: id, userId: channel.userId, generation: channel.generation, calendarId: channel.calendarId,
        active: true, expiresAt: { $gt: new Date() }, $or: [{ resourceId: { $exists: false } }, { resourceId }] }, { $set: { resourceId } }, { session });
      if (!bound.matchedCount) throw new NotFoundException();
      const changed = await this.calendar.connections.updateOne({ userId: channel.userId, generation: channel.generation, calendarId: channel.calendarId, status: 'connected' },
        { $set: { nextSyncAt: new Date() } }, { session });
      if (!changed.matchedCount) throw new NotFoundException();
    });
    const current = await this.calendar.connections.findOne({ userId: channel.userId, generation: channel.generation, status: 'connected' }).lean();
    if (current?.viewWindow) await this.calendar.requestSync(channel.userId, current.viewWindow, true, channel.generation);
    // No-body hint only. Duplicate/order does not advance cursor. DB commit is required before ACK.
    return { ok: true };
  }
}
@Controller('integrations/google-calendar')
export class CalendarWebhookController {
  constructor(private readonly webhook: CalendarWebhook) {}
  @Post('webhook') @HttpCode(204)
  async receive(@Headers() headers: Record<string, string | string[] | undefined>) {
    try { await this.webhook.receive(headers); }
    catch (error) { if (error instanceof NotFoundException) throw error; throw new ServiceUnavailableException({ code: 'WEBHOOK_UNAVAILABLE' }); }
  }
}
