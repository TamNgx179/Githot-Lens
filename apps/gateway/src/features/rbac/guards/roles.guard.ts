import { CanActivate, ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Role } from '../enums/role.enum.js';
export const Roles = (...roles: Role[]) => SetMetadata('roles', roles);
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}
  canActivate(context: ExecutionContext) {
    const required = this.reflector.getAllAndOverride<Role[]>('roles', [context.getHandler(), context.getClass()]) || [];
    if (!required.length) return true;
    const user = context.switchToHttp().getRequest().user;
    if (!user || !Array.isArray(user.roles) || !required.some(role => user.roles.includes(role))) throw new ForbiddenException({ code: 'ROLE_FORBIDDEN' });
    return true;
  }
}
