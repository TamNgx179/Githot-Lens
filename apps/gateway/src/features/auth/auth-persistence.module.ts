import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { AuthSession, AuthSessionSchema } from './schemas/auth-session.schema.js';
import { PasswordReset, PasswordResetSchema } from './schemas/password-reset.schema.js';
import { EmailVerification, EmailVerificationSchema } from './schemas/email-verification.schema.js';
import { OAuthIdentity, OAuthIdentitySchema } from '../oauth/schemas/oauth-identity.schema.js';
export const authModels = [
  { name: User.name, schema: UserSchema }, { name: AuthSession.name, schema: AuthSessionSchema },
  { name: PasswordReset.name, schema: PasswordResetSchema }, { name: EmailVerification.name, schema: EmailVerificationSchema },
  { name: OAuthIdentity.name, schema: OAuthIdentitySchema },
];
@Module({ imports: [MongooseModule.forFeature(authModels)], exports: [MongooseModule] })
export class AuthPersistenceModule {}
