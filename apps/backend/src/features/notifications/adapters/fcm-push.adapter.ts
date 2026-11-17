import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { applicationDefault, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import type { PushDelivery } from './push-delivery.js';

@Injectable()
export class FcmPushAdapter implements PushDelivery {
  private app?: App;

  prepare(): void {
    try {
      this.app = getApps().find((a) => a.name === 'lens-push') ||
        initializeApp({ credential: applicationDefault() }, 'lens-push');
    } catch {
      throw new ServiceUnavailableException({ code: 'PUSH_NOT_CONFIGURED' });
    }
  }

  async sendJobReady(token: string, jobId: string): Promise<'sent' | 'invalid-token'> {
    if (!this.app) this.prepare();
    try {
      await getMessaging(this.app).send({
        token,
        notification: {
          title: 'Githot Lens',
          body: 'Your result is ready. Open the app to view it.',
        },
        data: { kind: 'job-ready', jobId },
        // Same tag/collapse key per job: a duplicate delivery replaces the notification instead of stacking.
        android: { collapseKey: `job-${jobId}`.slice(0, 64), notification: { channelId: 'lens-updates', tag: jobId }, ttl: 3600000 },
      });
      return 'sent';
    } catch (error: unknown) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token') return 'invalid-token';
      throw new ServiceUnavailableException({ code: 'PUSH_TEMPORARILY_UNAVAILABLE' });
    }
  }
}
