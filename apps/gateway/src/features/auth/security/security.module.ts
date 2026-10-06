import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';
import { AuthPersistenceModule } from '../auth-persistence.module.js';
import { SessionService } from './session.service.js';
@Global()
@Module({
  imports: [AuthPersistenceModule, JwtModule.registerAsync({ inject: [Configuration], useFactory: (config: Configuration) => ({
    secret: config.jwtSecret,
    signOptions: { algorithm: 'HS256', issuer: config.issuer, audience: config.audience, expiresIn: config.accessSeconds },
    verifyOptions: { algorithms: ['HS256'], issuer: config.issuer, audience: config.audience },
  }) })],
  providers: [SessionService], exports: [SessionService],
})
export class SecurityModule {}
