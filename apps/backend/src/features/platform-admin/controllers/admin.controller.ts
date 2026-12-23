import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Principal } from '../../auth/security/session.service.js';
import { AccessTokenGuard } from '../../rbac/guards/access-token.guard.js';
import { Roles, RolesGuard } from '../../rbac/guards/roles.guard.js';
import { Role } from '../../rbac/enums/role.enum.js';
import { AdminAuditService } from '../services/admin-audit.service.js';
import { AdminStatusService } from '../services/admin-status.service.js';

export const ADMIN_READ = [Role.Viewer, Role.Operator, Role.Owner];
export const ADMIN_WRITE = [Role.Operator, Role.Owner];

/**
 * Roles come from the user record on every request (SessionService), so revoking a role is immediate.
 * Password-authenticated sessions and current admin roles protect reads and writes.
 */
@Controller('admin')
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles(...ADMIN_READ)
export class AdminController {
  constructor(private readonly audit: AdminAuditService, private readonly statusService: AdminStatusService) {}
  @Get('me') me(@Req() req: { user: Principal }) {
    const roles = req.user.roles.filter(role => ADMIN_READ.includes(role));
    return { userId: req.user.userId, roles, canWrite: roles.some(role => ADMIN_WRITE.includes(role)) };
  }
  @Get('status') status() { return this.statusService.status(); }
  /** Clears a provider cooldown/quota pause for every process. Operator/owner only, reason required, audited. */
  @Post('ai/providers/:provider/resume') @HttpCode(200) @Roles(...ADMIN_WRITE)
  resume(@Req() req: { user: Principal }, @Param('provider') provider: string, @Body() body: { reason?: unknown }) {
    return this.statusService.resumeProvider(req.user.userId, String(provider).slice(0, 20), body?.reason as string);
  }
  /** Tries Zalo again before the automatic retry time. Same rules as resuming a provider. */
  @Post('zalo/retry') @HttpCode(200) @Roles(...ADMIN_WRITE)
  retryZalo(@Req() req: { user: Principal }, @Body() body: { reason?: unknown }) { return this.statusService.retryZalo(req.user.userId, body?.reason as string); }
  @Get('audit') list(@Query('before') before?: string, @Query('limit') limit?: string) {
    return this.audit.list(before || undefined, Number(limit) || 50);
  }
}
