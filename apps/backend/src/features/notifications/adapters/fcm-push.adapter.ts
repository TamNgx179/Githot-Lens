import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { applicationDefault, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging, type TokenMessage } from 'firebase-admin/messaging';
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

  sendJobReady(token: string, jobId: string) {
    return this.send({
      token,
      notification: { title: 'Githot Lens', body: 'Your result is ready. Open the app to view it.' },
      data: { kind: 'job-ready', jobId },
      // Same tag/collapse key per job: a duplicate delivery replaces the notification instead of stacking.
      android: { collapseKey: `job-${jobId}`.slice(0, 64), notification: { channelId: 'lens-updates', tag: jobId }, ttl: 3600000 },
    });
  }

  /** Vietnamese, like every message of the Zalo bot. The lock screen never shows the event. */
  sendZaloDraft(token: string, draftId: string, count: number, confirmed: boolean) {
    return this.send({
      token,
      notification: { title: 'Githot Lens', body: confirmed ? 'Bạn đã xác nhận lịch trên Zalo. Bấm để lưu vào lịch.' : count > 1 ? `Có ${count} bản nháp lịch mới từ Zalo. Bấm để kiểm tra.` : 'Có bản nháp lịch mới từ Zalo. Bấm để kiểm tra.' },
      data: { kind: 'zalo-draft', draftId, count: String(count) },
      android: { collapseKey: `zalo-${draftId}`.slice(0, 64), notification: { channelId: 'lens-updates', tag: `zalo-${draftId}` }, ttl: 3600000 },
    });
  }

  private async send(message: TokenMessage): Promise<'sent' | 'invalid-token'> {
    if (!this.app) this.prepare();
    try {
      await getMessaging(this.app).send(message);
      return 'sent';
    } catch (error: unknown) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token') return 'invalid-token';
      throw new ServiceUnavailableException({ code: 'PUSH_TEMPORARILY_UNAVAILABLE' });
    }
  }
}
