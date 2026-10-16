import { Module } from '@nestjs/common';
import { CalendarPersistenceModule } from './calendar.persistence.js';
import { CalendarService } from './calendar.service.js';
import { CalendarController } from './calendar.controller.js';
import { CalendarConfig } from './calendar.config.js';
import { CalendarQuota } from './calendar.quota.js';
import { GoogleCalendarTransport } from './google-calendar.transport.js';
import { AuthPersistenceModule } from '../auth/auth-persistence.module.js';
import { CalendarWebhook, CalendarWebhookController } from './calendar.webhook.js';
import { CalendarDispatch } from './calendar.dispatch.js';
@Module({ imports: [CalendarPersistenceModule, AuthPersistenceModule], controllers: [CalendarController, CalendarWebhookController],
  providers: [CalendarService, CalendarConfig, CalendarQuota, GoogleCalendarTransport, CalendarWebhook, CalendarDispatch],
  exports: [CalendarService, CalendarConfig, CalendarQuota, GoogleCalendarTransport, CalendarPersistenceModule, CalendarWebhook] })
export class CalendarModule {}
