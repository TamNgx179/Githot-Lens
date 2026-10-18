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
  async watch(c: CalendarConnection, call: (path: string, method: string, body: object) => Promise<any>) {
    if (!this.calendar.config.webhookUrl) return;
    const id = randomUUID(), token = randomBytes(32).toString('base64url');
    // Save pending binding before watch: Google can send initial sync before HTTP response arrives.
    await this.channels.create({ _id: id, userId: c.userId, generation: c.generation, calendarId: c.calendarId,
      tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 86400000), active: true });
    try {
      const channel = await call(`calendars/${encodeURIComponent(c.calendarId!)}/events/watch`, 'POST',
        { id, type: 'web_hook', address: this.calendar.config.webhookUrl, token, expiration: String(Date.now() + 86400000) });
      if (!channel.resourceId || !Number.isFinite(Number(channel.expiration))) throw new CalendarFailure('PROVIDER_INVALID');
      const result = await this.channels.updateOne({ _id: id, active: true, $or: [{ resourceId: { $exists: false } }, { resourceId: channel.resourceId }] },
        { $set: { resourceId: channel.resourceId, expiresAt: new Date(Number(channel.expiration)) } });
      if (!result.matchedCount) throw new CalendarFailure('CHANNEL_BINDING_INVALID');
      await this.calendar.connections.updateOne({ userId: c.userId, generation: c.generation }, { $set: { watchDueAt: new Date(Math.max(Date.now() + 60000, Number(channel.expiration) - 3600000)) } });
      // Keep old channel until new one bound. Stop provider channels best effort, never delete events.
      const old = await this.channels.find({ userId: c.userId, generation: c.generation, active: true, _id: { $ne: id }, resourceId: { $exists: true } }).lean();
      for (const record of old) {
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
      const bound = await this.channels.updateOne({ _id: id, active: true, $or: [{ resourceId: { $exists: false } }, { resourceId }] }, { $set: { resourceId } }, { session });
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
