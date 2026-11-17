import { Module } from '@nestjs/common';
import { AuthPersistenceModule } from '../auth/auth-persistence.module.js';
import { SecurityModule } from '../auth/security/security.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationInbox } from './notification-inbox.service.js';
import { NotificationsService } from './notifications.service.js';
import { PUSH_DELIVERY } from './adapters/push-delivery.js';
import { FcmPushAdapter } from './adapters/fcm-push.adapter.js';
@Module({
  imports: [AuthPersistenceModule, SecurityModule],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationInbox, { provide: PUSH_DELIVERY, useClass: FcmPushAdapter }],
  exports: [NotificationsService],
})
export class NotificationsModule {}
