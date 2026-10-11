import 'reflect-metadata';
import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { Test } from '@nestjs/testing';
const sendMail = jest.fn<(...args: any[]) => Promise<unknown>>();
const createTransport = jest.fn(() => ({ sendMail }));
jest.unstable_mockModule('nodemailer', () => ({ createTransport }));
const { MailService } = await import('../src/features/mail/mail.service.js');
const { MailModule } = await import('../src/features/mail/mail.module.js');
const { MAIL_DELIVERY } = await import('../src/features/mail/adapters/mail-delivery.js');
const { SmtpMailAdapter } = await import('../src/features/mail/adapters/smtp-mail.adapter.js');
const { Configuration, ConfigurationModule } = await import('../src/infrastructure/config/configuration.module.js');
const config = {
  smtpUrl: 'smtp://synthetic.invalid:587', mailFrom: 'sender@example.invalid',
  publicAuthUrl: 'https://lens.example.invalid/v1/auth/action',
};

describe('SMTP adapter and mail policy', () => {
  beforeEach(() => { sendMail.mockReset(); createTransport.mockClear(); });
  it('uses TLS and existing timeouts; reset goes to account email with token in fragment', async () => {
    sendMail.mockResolvedValue({ accepted: ['recipient@example.invalid'] });
    const service = new MailService(config as Configuration, new SmtpMailAdapter(config as Configuration));
    await service.sendToken('recipient@example.invalid', 'reset-password', 'synthetic-token');
    expect(createTransport).toHaveBeenCalledWith({ url: config.smtpUrl, requireTLS: true, connectionTimeout: 10000, socketTimeout: 10000 });
    const message = sendMail.mock.calls[0][0];
    expect(message.to).toBe('recipient@example.invalid');
    expect(message.from).toBe(config.mailFrom);
    expect(message.subject).toBe('Reset your Githot Lens password');
    const url = new URL(message.text.split('\n')[0].replace('Open this link to continue: ', ''));
    expect(url.search).toBe('');
    expect(new URLSearchParams(url.hash.slice(1)).get('token')).toBe('synthetic-token');
  });
  it('fails closed when configuration missing and hides provider errors', async () => {
    const adapter = new SmtpMailAdapter(config as Configuration);
    await expect(new MailService({ ...config, smtpUrl: '' } as Configuration, adapter)
      .sendToken('recipient@example.invalid', 'reset-password', 'synthetic-token'))
      .rejects.toMatchObject({ response: { code: 'MAIL_NOT_CONFIGURED' } });
    expect(createTransport).not.toHaveBeenCalled();
    sendMail.mockRejectedValue(new Error('synthetic provider failure'));
    await expect(new MailService(config as Configuration, adapter)
      .sendToken('recipient@example.invalid', 'reset-password', 'synthetic-token'))
      .rejects.toMatchObject({ response: { code: 'MAIL_UNAVAILABLE' } });
  });
  it('Nest DI can replace the delivery port without replacing business service', async () => {
    const send = jest.fn<(...args: any[]) => Promise<void>>().mockResolvedValue(undefined);
    const module = await Test.createTestingModule({ imports: [ConfigurationModule, MailModule] })
      .overrideProvider(Configuration).useValue(config)
      .overrideProvider(MAIL_DELIVERY).useValue({ send }).compile();
    try {
      await module.get(MailService).sendToken('recipient@example.invalid', 'verify-email', 'synthetic-token');
      expect(send).toHaveBeenCalledWith(expect.objectContaining({ to: 'recipient@example.invalid', subject: 'Verify your Githot Lens email' }));
      expect(createTransport).not.toHaveBeenCalled();
    } finally { await module.close(); }
  });
});
