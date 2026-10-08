import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { SessionService } from '../../auth/security/session.service.js';
@Injectable()
export class AccessTokenGuard implements CanActivate {
  constructor(private readonly sessions: SessionService) {}
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest();
    const value = request.headers.authorization;
    if (typeof value !== 'string' || !/^Bearer [^\s]+$/.test(value)) throw new UnauthorizedException({ code: 'ACCESS_TOKEN_REQUIRED' });
    request.user = await this.sessions.authenticate(value.slice(7));
    return true;
  }
}
