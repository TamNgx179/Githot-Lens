import { Module } from '@nestjs/common';
import { GoogleOAuthService } from './services/google-oauth.service.js';
@Module({ providers: [GoogleOAuthService], exports: [GoogleOAuthService] })
export class OAuthModule {}
