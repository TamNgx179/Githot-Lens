import { Global, Module } from '@nestjs/common';
import { SecurityModule } from '../auth/security/security.module.js';
import { AdminController } from './controllers/admin.controller.js';
import { AdminAuditService } from './services/admin-audit.service.js';
import { AdminStatusService } from './services/admin-status.service.js';
import { AuthPersistenceModule } from '../auth/auth-persistence.module.js';
import { AdminMfaController } from './controllers/admin-mfa.controller.js';
import { AdminMfaGuard } from './mfa/admin-mfa.guard.js';
import { AdminMfaService } from './mfa/admin-mfa.service.js';

/** Admin API + audit sink + TOTP second factor. No rollback route, Docker socket or deploy command (BR-23). */
@Global()
@Module({
  imports: [SecurityModule, AuthPersistenceModule],
  controllers: [AdminController, AdminMfaController],
  providers: [AdminAuditService, AdminStatusService, AdminMfaService, AdminMfaGuard],
  exports: [AdminAuditService, AdminMfaService, AdminMfaGuard],
})
export class PlatformAdminModule {}
