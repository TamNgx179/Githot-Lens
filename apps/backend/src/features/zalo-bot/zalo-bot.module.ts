import { Module } from '@nestjs/common';
import { CalendarModule } from '../calendar/calendar.module.js';
import { FeatureFlagsModule } from '../feature-flags/feature-flags.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ZaloBotConfig } from './zalo-bot.config.js';
import { ZaloBotController, ZaloWebhookController } from './zalo-bot.controller.js';
import { ZaloBotProcessor } from './zalo-bot.processor.js';
import { ZaloBotPoller } from './zalo-bot.poller.js';
import { ZaloBotService } from './zalo-bot.service.js';
import { ZaloBotStore } from './zalo-bot.store.js';
import { ZaloDraftPushDispatcher } from './zalo-draft-push.dispatcher.js';
import { ZaloLinkPageController } from './zalo-link.page.js';
import { ZaloCalendarSaver } from './zalo-calendar.saver.js';
import { ZaloBotTransport } from './zalo-bot.transport.js';

@Module({ imports: [CalendarModule, FeatureFlagsModule, NotificationsModule], controllers: [ZaloBotController, ZaloWebhookController, ZaloLinkPageController],
  providers: [ZaloBotConfig, ZaloBotStore, ZaloBotService, ZaloBotTransport, ZaloBotProcessor, ZaloBotPoller, ZaloDraftPushDispatcher, ZaloCalendarSaver], exports: [ZaloBotConfig, ZaloBotStore] })
export class ZaloBotModule {}
