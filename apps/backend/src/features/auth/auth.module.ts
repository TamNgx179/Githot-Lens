import { AccountLinksController } from './controllers/account-links.controller.js';
import { PolicyPagesController } from './controllers/policy-pages.controller.js';
import { Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OAuthModule } from '../oauth/oauth.module.js';
import { MailModule } from '../mail/mail.module.js';
import { AuthPersistenceModule } from './auth-persistence.module.js';
import { SecurityModule } from './security/security.module.js';
import { BrowserOAuthService } from './services/browser-oauth.service.js';
import { AuthLinksController } from './controllers/auth-links.controller.js';
import { NativeGoogleController } from './controllers/native-google.controller.js';
import { NativeGoogleService } from './services/native-google.service.js';
import { AccountCleanupModule } from '../account-cleanup/account-cleanup.module.js';
@Module({ imports: [OAuthModule, MailModule, AuthPersistenceModule, SecurityModule, AccountCleanupModule], controllers: [PolicyPagesController, AccountLinksController, AuthController, AuthLinksController, NativeGoogleController], providers: [AuthService, BrowserOAuthService, NativeGoogleService], exports: [AuthService] })
export class AuthModule {}
