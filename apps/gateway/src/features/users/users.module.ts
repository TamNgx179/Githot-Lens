import { Module } from '@nestjs/common';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { AuthPersistenceModule } from '../auth/auth-persistence.module.js';
import { SecurityModule } from '../auth/security/security.module.js';
import { AuthModule } from '../auth/auth.module.js';
@Module({ imports: [AuthPersistenceModule, SecurityModule, AuthModule], controllers: [UsersController], providers: [UsersService], exports: [UsersService] })
export class UsersModule {}
