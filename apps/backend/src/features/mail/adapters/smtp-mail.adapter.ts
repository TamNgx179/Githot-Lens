import { Injectable } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';
import type { MailDelivery, MailMessage } from './mail-delivery.js';

@Injectable()
export class SmtpMailAdapter implements MailDelivery {
  constructor(private readonly config: Configuration) {}

  async send(message: MailMessage): Promise<void> {
    await createTransport({
      url: this.config.smtpUrl,
      requireTLS: true,
      connectionTimeout: 10000,
      socketTimeout: 10000,
    }).sendMail(message);
  }
}
