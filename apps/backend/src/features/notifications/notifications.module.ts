import { Module } from '@nestjs/common';
import { AuthPersistenceModule } from '../auth/auth-persistence.module.js';
import { SecurityModule } from '../auth/security/security.module.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
@Module({
  imports: [AuthPersistenceModule, SecurityModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
