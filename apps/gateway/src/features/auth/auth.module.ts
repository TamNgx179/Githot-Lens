import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OAuthModule } from '../oauth/oauth.module.js';
import { MailModule } from '../mail/mail.module.js';
import { AuthPersistenceModule } from './auth-persistence.module.js';
import { SecurityModule } from './security/security.module.js';
@Module({ imports: [OAuthModule, MailModule, AuthPersistenceModule, SecurityModule], controllers: [AuthController], providers: [AuthService], exports: [AuthService] })
export class AuthModule {}
