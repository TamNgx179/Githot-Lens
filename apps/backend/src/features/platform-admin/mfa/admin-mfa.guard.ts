import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Principal } from '../../auth/security/session.service.js';
import { AdminMfaService } from './admin-mfa.service.js';

/** Routes a not-yet-verified admin must reach: who am I, and the MFA enrollment/verification itself. */
export const SkipAdminMfa = () => SetMetadata('skipAdminMfa', true);

/**
 * Runs after AccessTokenGuard + RolesGuard on every /v1/admin route. Reads need a session verified
 * within 12 h; anything that changes state (non-GET) needs a code entered within 15 min (step-up).
 */
@Injectable()
export class AdminMfaGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly mfa: AdminMfaService) {}
  async canActivate(context: ExecutionContext) {
    if (this.reflector.getAllAndOverride<boolean>('skipAdminMfa', [context.getHandler(), context.getClass()])) return true;
    const request = context.switchToHttp().getRequest<{ user: Principal; method: string }>();
    await this.mfa.assert(request.user, !['GET', 'HEAD'].includes(request.method));
    return true;
  }
}
