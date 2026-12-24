import {
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash } from 'node:crypto';
import { Model } from 'mongoose';
import { PUSH_DELIVERY, type PushDelivery, type PushLanguage } from './adapters/push-delivery.js';
import { User } from '../users/schemas/user.schema.js';
import { denied } from '../auth/security/session.service.js';
import { DeviceDto } from './dto/device.dto.js';
import { AuthSession } from '../auth/schemas/auth-session.schema.js';

@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(User.name) private readonly users: Model<User>,
    @InjectModel(AuthSession.name)
    private readonly sessions: Model<AuthSession>,
    @Inject(PUSH_DELIVERY) private readonly delivery: PushDelivery,
  ) {}
  async register(userId: string, dto: DeviceDto, sessionId: string) {
    const owner = await this.users.exists({ _id: userId, status: 'active' });
    if (!owner) throw denied();
    // One physical token must not retain the previous account's subscription.
    await this.users.updateMany(
      { _id: { $ne: userId }, 'pushDevices.token': dto.token },
      { $pull: { pushDevices: { token: dto.token } } },
    );
    // Pipeline atomically replaces this installation, keeping at most five devices.
    const result = await this.users
      .updateOne(
        { _id: userId, status: 'active' },
        [
          {
            $set: {
              pushDevices: {
                $slice: [
                  {
                    $concatArrays: [
                      {
                        $filter: {
                          input: { $ifNull: ['$pushDevices', []] },
                          as: 'd',
                          cond: {
                            $and: [
                              {
                                $ne: ['$$d.installationId', dto.installationId],
                              },
                              { $ne: ['$$d.token', dto.token] },
                            ],
                          },
                        },
                      },
                      [
                        {
                          installationId: dto.installationId,
                          token: dto.token,
                          sessionId,
                          updatedAt: new Date(),
                          ...(dto.language ? { language: dto.language } : {}),
                        },
                      ],
                    ],
                  },
                  -5,
                ],
              },
            },
          },
        ],
        { updatePipeline: true },
      )
      .catch((error: any) => {
        if (error.code === 11000)
          throw new ConflictException({ code: 'PUSH_DEVICE_CONFLICT' });
        throw new ServiceUnavailableException({
          code: 'PUSH_REGISTRATION_UNAVAILABLE',
        });
      });
    if (!result.matchedCount) throw denied();
    return { enabled: process.env.FCM_ENABLED === 'true' };
  }
  async remove(userId: string, installationId: string) {
    await this.users.updateOne(
      { _id: userId },
      { $pull: { pushDevices: { installationId } } },
    );
    return { ok: true };
  }
  /**
   * Internal boundary for the worker's outbox drain; never a public send endpoint.
   * `already` holds device keys that got this job's ping in an earlier attempt, so a retry never
   * notifies the same device twice. A device whose registration is older than 30 days, whose token
   * FCM rejected, or whose session was signed out/revoked is unbound here instead of being skipped
   * forever. One failing device does not stop the others; `retry` tells the caller to try again later.
   */
  async sendJobReady(userId: string, jobId: string, already: readonly string[] = []): Promise<JobReadyDelivery> {
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(jobId)) throw new Error('INVALID_JOB_ID');
    return this.deliver(userId, already, (token, language) => this.delivery.sendJobReady(token, jobId, language));
  }
  /** Same owner, session and device rules as `sendJobReady`; used only by the worker's Zalo draft outbox. */
  async sendZaloDraft(userId: string, draftId: string, count: number, already: readonly string[] = [], confirmed = false): Promise<JobReadyDelivery> {
    if (!/^[a-f0-9]{32}$/.test(draftId)) throw new Error('INVALID_DRAFT_ID');
    return this.deliver(userId, already, (token, language) => this.delivery.sendZaloDraft(token, draftId, count, confirmed, language));
  }
  private async deliver(userId: string, already: readonly string[], send: (token: string, language?: PushLanguage) => Promise<'sent' | 'invalid-token'>): Promise<JobReadyDelivery> {
    if (process.env.FCM_ENABLED !== 'true')
      throw new ServiceUnavailableException({ code: 'PUSH_NOT_CONFIGURED' });
    const user = await this.users
      .findOne({ _id: userId, status: 'active', pushEnabled: true })
      .select('+pushDevices');
    if (!user) return { sent: 0, delivered: [], retry: false };
    this.delivery.prepare();
    const delivered: string[] = [];
    const seen = new Set<string>(already);
    let retry = false;
    const unbind = (token: string) => this.users.updateOne({ _id: userId }, { $pull: { pushDevices: { token } } });
    for (const device of user.pushDevices) {
      const key = pushDeviceKey(device);
      // Same installation or same token listed twice must not produce two notifications.
      if (seen.has(key) || seen.has(pushDeviceKey({ token: device.token }))) continue;
      if (!(device.updatedAt > new Date(Date.now() - PUSH_DEVICE_MAX_AGE_MS))) { await unbind(device.token); continue; }
      if (
        !(await this.sessions.exists({
          _id: device.sessionId,
          userId,
          authVersion: user.authVersion,
          revokedAt: { $exists: false },
          expiresAt: { $gt: new Date() },
        }))
      ) { await unbind(device.token); continue; }
      let outcome: 'sent' | 'invalid-token';
      try {
        outcome = await send(device.token, device.language);
      } catch {
        retry = true;
        continue;
      }
      seen.add(key); seen.add(pushDeviceKey({ token: device.token }));
      if (outcome === 'sent') delivered.push(key);
      else await unbind(device.token);
    }
    return { sent: delivered.length, delivered, retry };
  }
}

export const PUSH_DEVICE_MAX_AGE_MS = 30 * 86_400_000;
export interface JobReadyDelivery {
  sent: number;
  /** Opaque keys of the devices reached in this attempt; safe to store (no token, no installation id). */
  delivered: string[];
  /** At least one device failed for a transient reason. */
  retry: boolean;
}
/** Stable, non-reversible device key for dedupe records. */
export function pushDeviceKey(device: { installationId?: string; token: string }) {
  return createHash('sha256').update(device.installationId ? `i:${device.installationId}` : `t:${device.token}`).digest('hex').slice(0, 24);
}
