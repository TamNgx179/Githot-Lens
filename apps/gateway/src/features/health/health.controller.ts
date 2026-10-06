import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
@Controller('health')
export class HealthController {
  constructor(@InjectConnection() private readonly connection: Connection) {}
  @Get('liveness') liveness() { return { status: 'ok', authenticationImplemented: true }; }
  @Get('readiness') async readiness() {
    if (this.connection.readyState !== 1) throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' });
    try { await this.connection.db!.admin().ping(); }
    catch { throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' }); }
    return { status: 'ready', scope: 'auth-api', externalProvidersVerified: false };
  }
}
