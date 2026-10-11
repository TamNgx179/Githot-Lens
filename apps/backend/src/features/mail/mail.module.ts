import { Module } from '@nestjs/common';
import { MailService } from './mail.service.js';
import { MAIL_DELIVERY } from './adapters/mail-delivery.js';
import { SmtpMailAdapter } from './adapters/smtp-mail.adapter.js';
@Module({ providers: [MailService, { provide: MAIL_DELIVERY, useClass: SmtpMailAdapter }], exports: [MailService] })
export class MailModule {}
