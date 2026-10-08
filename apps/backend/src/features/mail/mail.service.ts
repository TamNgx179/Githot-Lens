import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { Configuration } from '../../infrastructure/config/configuration.module.js';
@Injectable()
export class MailService {
  constructor(private readonly config: Configuration) {}
  async sendToken(email: string, purpose: 'verify-email' | 'reset-password', token: string) {
    if (!this.config.smtpUrl || !this.config.mailFrom || !this.config.publicAuthUrl) throw new ServiceUnavailableException({ code: 'MAIL_NOT_CONFIGURED' });
    const url = new URL(this.config.publicAuthUrl);
    // Fragment tránh token lọt vào access log/referrer; frontend nhận và POST body.
    url.hash = new URLSearchParams({ purpose, token }).toString();
    try {
      await createTransport({ url: this.config.smtpUrl, requireTLS: true, connectionTimeout: 10000, socketTimeout: 10000 }).sendMail({
        from: this.config.mailFrom, to: email,
        subject: purpose === 'verify-email' ? 'Verify your Githot Lens email' : 'Reset your Githot Lens password',
        text: `Open this link to continue: ${url.toString()}\nIf you did not request this, you can ignore this email.`,
      });
    } catch { throw new ServiceUnavailableException({ code: 'MAIL_UNAVAILABLE', message: 'Email could not be sent. Please try again later.' }); }
  }
}
