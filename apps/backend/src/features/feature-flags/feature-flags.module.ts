import { Global, Module } from '@nestjs/common';
import { SecurityModule } from '../auth/security/security.module.js';
import { AdminFlagsController } from './controllers/admin-flags.controller.js';
import { FeatureFlagGuard } from './feature-flag.guard.js';
import { FeatureFlagsService } from './services/feature-flags.service.js';

/** Global so feature controllers can declare @RequireFlag without importing admin code. */
@Global()
@Module({
  imports: [SecurityModule],
  controllers: [AdminFlagsController],
  providers: [FeatureFlagsService, FeatureFlagGuard],
  exports: [FeatureFlagsService, FeatureFlagGuard],
})
export class FeatureFlagsModule {}
