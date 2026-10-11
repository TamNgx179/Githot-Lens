import {
  ConflictException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PUSH_DELIVERY, type PushDelivery } from './adapters/push-delivery.js';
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
  /** Internal boundary for the future single BullMQ processor; never a public send endpoint. */
  async sendJobReady(userId: string, jobId: string) {
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(jobId)) throw new Error('INVALID_JOB_ID');
    if (process.env.FCM_ENABLED !== 'true')
      throw new ServiceUnavailableException({ code: 'PUSH_NOT_CONFIGURED' });
    const user = await this.users
      .findOne({ _id: userId, status: 'active', pushEnabled: true })
      .select('+pushDevices');
    if (!user) return { sent: 0 };
    this.delivery.prepare();
    let sent = 0;
    for (const device of user.pushDevices.filter(
      (d) => d.updatedAt > new Date(Date.now() - 30 * 86400000),
    )) {
      if (
        !(await this.sessions.exists({
          _id: device.sessionId,
          userId,
          authVersion: user.authVersion,
          revokedAt: { $exists: false },
          expiresAt: { $gt: new Date() },
        }))
      )
        continue;
      const outcome = await this.delivery.sendJobReady(device.token, jobId);
      if (outcome === 'sent') {
        sent++;
      } else {
        await this.users.updateOne(
          { _id: userId },
          { $pull: { pushDevices: { token: device.token } } },
        );
      }
    }
    return { sent };
  }
}
