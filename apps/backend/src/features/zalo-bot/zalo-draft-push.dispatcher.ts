import { Injectable } from '@nestjs/common';
import { FeatureFlagsService } from '../feature-flags/services/feature-flags.service.js';
import { PUSH_FRESH_MS, PUSH_MAX_ATTEMPTS, PUSH_RETRY_MS } from '../notifications/job-ready-push.dispatcher.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { released, ZaloBotStore, type ZaloDraft, type ZaloDraftPush } from './zalo-bot.store.js';

type Outcome = Pick<ZaloDraftPush, 'state' | 'devices' | 'nextAt' | 'code'>;

/**
 * Worker-only drain of the outbox stored on Zalo drafts, with the same rules as JobReadyPushDispatcher:
 * claimed once, retried only while fresh and only for devices not reached yet, and a claim interrupted
 * mid-send stays `sending` because delivery is unknown. Deleting the draft or unlinking removes the entry.
 */
@Injectable()
export class ZaloDraftPushDispatcher {
  private draining = false;
  constructor(private readonly store: ZaloBotStore, private readonly notifications: NotificationsService, private readonly flags: FeatureFlagsService) {}

  async drain(limit = 20): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      const now = new Date(), from = { $gt: new Date(+now - PUSH_FRESH_MS) };
      // A draft that waited for an answer in Zalo is new to the app only once that wait is over.
      const fresh = { $and: [released(now), { $or: [{ createdAt: from }, { 'ask.until': from }] }] };
      const disabled = process.env.FCM_ENABLED !== 'true' ? 'PUSH_NOT_CONFIGURED' : !await this.flags.isEnabled('jobReadyPush') ? 'FEATURE_DISABLED' : null;
      if (disabled) {
        // Closed instead of left pending, so enabling later cannot announce old drafts.
        await this.store.drafts.updateMany({ 'push.state': { $in: ['pending', 'retry'] }, ...fresh }, { $set: { 'push.state': 'skipped', 'push.code': disabled, 'push.at': new Date() } });
        return;
      }
      for (let count = 0; count < limit; count++) {
        const claim = await this.store.drafts.findOneAndUpdate(
          { ...fresh, $or: [{ 'push.state': 'pending' }, { 'push.state': 'retry', 'push.nextAt': { $lte: new Date() } }] },
          { $set: { 'push.state': 'sending', 'push.at': new Date() }, $inc: { 'push.attempts': 1 }, $unset: { 'push.nextAt': '' } },
          { sort: { createdAt: 1 }, returnDocument: 'after' });
        if (!claim) break;
        const outcome = await this.send(claim);
        await this.store.drafts.updateOne({ _id: claim._id, 'push.state': 'sending' }, { $set: { push: { ...outcome, count: claim.push!.count, attempts: claim.push!.attempts, at: new Date() } } });
      }
    } finally { this.draining = false; }
  }

  private async send(claim: ZaloDraft): Promise<Outcome> {
    const { count, attempts, devices: before = [] } = claim.push!;
    try {
      const result = await this.notifications.sendZaloDraft(claim.userId, claim._id, count, before, claim.approved === true), devices = [...before, ...result.delivered];
      if (result.retry) {
        const nextAt = new Date(Date.now() + (PUSH_RETRY_MS[attempts - 1] ?? 0));
        if (attempts < PUSH_MAX_ATTEMPTS && +nextAt < Math.max(+claim.createdAt, +(claim.ask?.until ?? 0)) + PUSH_FRESH_MS) return { state: 'retry', devices, nextAt };
        return { state: devices.length ? 'sent' : 'failed', devices, code: 'PUSH_TEMPORARILY_UNAVAILABLE' };
      }
      return devices.length ? { state: 'sent', devices } : { state: 'skipped', code: 'NO_ELIGIBLE_DEVICE' };
    } catch { return { state: 'failed', code: 'PUSH_FAILED' }; }
  }
}
