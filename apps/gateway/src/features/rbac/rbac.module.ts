import { Global, Module } from '@nestjs/common';
import { AccessTokenGuard } from './guards/access-token.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { SecurityModule } from '../auth/security/security.module.js';
@Global()
@Module({ imports: [SecurityModule], providers: [AccessTokenGuard, RolesGuard], exports: [AccessTokenGuard, RolesGuard] })
export class RbacModule {}
