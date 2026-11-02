import { Global, Module } from '@nestjs/common';
import { SecurityModule } from '../auth/security/security.module.js';
import { AdminController } from './controllers/admin.controller.js';
import { AdminAuditService } from './services/admin-audit.service.js';
import { AdminStatusService } from './services/admin-status.service.js';

/** Read-only admin API + audit sink. No rollback route, Docker socket or deploy command (BR-23). */
@Global()
@Module({
  imports: [SecurityModule],
  controllers: [AdminController],
  providers: [AdminAuditService, AdminStatusService],
  exports: [AdminAuditService],
})
export class PlatformAdminModule {}
