import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Configuration } from '../../infrastructure/config/configuration.module.js';
import { MAIL_DELIVERY, type MailDelivery } from './adapters/mail-delivery.js';
@Injectable()
export class MailService {
  constructor(
    private readonly config: Configuration,
    @Inject(MAIL_DELIVERY) private readonly delivery: MailDelivery,
  ) {}
  async sendToken(email: string, purpose: 'verify-email' | 'reset-password', token: string) {
    if (!this.config.smtpUrl || !this.config.mailFrom || !this.config.publicAuthUrl) throw new ServiceUnavailableException({ code: 'MAIL_NOT_CONFIGURED' });
    const url = new URL(this.config.publicAuthUrl);
    // Fragment tránh token lọt vào access log/referrer; frontend nhận và POST body.
    url.hash = new URLSearchParams({ purpose, token }).toString();
    try {
      await this.delivery.send({
        from: this.config.mailFrom, to: email,
        subject: purpose === 'verify-email' ? 'Verify your Githot Lens email' : 'Reset your Githot Lens password',
        text: `Open this link to continue: ${url.toString()}\nIf you did not request this, you can ignore this email.`,
      });
    } catch { throw new ServiceUnavailableException({ code: 'MAIL_UNAVAILABLE', message: 'Email could not be sent. Please try again later.' }); }
  }
}
