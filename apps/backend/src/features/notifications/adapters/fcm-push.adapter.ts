import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { applicationDefault, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging, type TokenMessage } from 'firebase-admin/messaging';
import type { PushDelivery, PushLanguage } from './push-delivery.js';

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

  /** The lock screen never shows document or event text. */
  sendJobReady(token: string, jobId: string, language: PushLanguage = 'en') {
    return this.send({
      token,
      notification: { title: 'Githot Lens', body: language === 'vi' ? 'Kết quả đã sẵn sàng. Mở ứng dụng để xem.' : 'Your result is ready. Open the app to view it.' },
      data: { kind: 'job-ready', jobId },
      // Same tag/collapse key per job: a duplicate delivery replaces the notification instead of stacking.
      android: { collapseKey: `job-${jobId}`.slice(0, 64), notification: { channelId: 'lens-updates', tag: jobId }, ttl: 3600000 },
    });
  }

  sendZaloDraft(token: string, draftId: string, count: number, confirmed: boolean, language: PushLanguage = 'vi') {
    const body = language === 'en'
      ? confirmed ? 'You confirmed a schedule in Zalo. Tap to save it.' : count > 1 ? `${count} new draft events from Zalo. Tap to review them.` : 'New draft event from Zalo. Tap to review it.'
      : confirmed ? 'Bạn đã xác nhận lịch trên Zalo. Bấm để lưu vào lịch.' : count > 1 ? `Có ${count} bản nháp lịch mới từ Zalo. Bấm để kiểm tra.` : 'Có bản nháp lịch mới từ Zalo. Bấm để kiểm tra.';
    return this.send({
      token,
      notification: { title: 'Githot Lens', body },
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
