import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { Configuration } from '../../infrastructure/config/configuration.module.js';
@Injectable()
export class MailService {
  constructor(private readonly config: Configuration) {}
  async sendToken(email: string, purpose: 'verify-email' | 'reset-password', token: string) {
    const url = new URL(this.config.publicAuthUrl);
    // Fragment tránh token lọt vào access log/referrer; frontend nhận và POST body.
    url.hash = new URLSearchParams({ purpose, token }).toString();
    try {
      await createTransport({ url: this.config.smtpUrl, requireTLS: true, connectionTimeout: 10000, socketTimeout: 10000 }).sendMail({
        from: this.config.mailFrom, to: email,
        subject: purpose === 'verify-email' ? 'Xác minh email Githot Lens' : 'Đặt lại mật khẩu Githot Lens',
        text: `Mở liên kết để tiếp tục: ${url.toString()}\nNếu không yêu cầu, bạn có thể bỏ qua email này.`,
      });
    } catch { throw new ServiceUnavailableException({ code: 'MAIL_UNAVAILABLE', message: 'Không gửi được email. Hãy thử lại sau.' }); }
  }
}
