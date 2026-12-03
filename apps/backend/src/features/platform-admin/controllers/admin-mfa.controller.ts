import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { Principal } from '../../auth/security/session.service.js';
import { AccessTokenGuard } from '../../rbac/guards/access-token.guard.js';
import { Roles, RolesGuard } from '../../rbac/guards/roles.guard.js';
import { AdminMfaService } from '../mfa/admin-mfa.service.js';
import { ADMIN_READ } from './admin.controller.js';

/** Enrollment and verification. Only admin roles reach it; reset is server-side (scripts/admin/reset-mfa.mjs). */
@Controller('admin/mfa')
@UseGuards(AccessTokenGuard, RolesGuard)
@Roles(...ADMIN_READ)
export class AdminMfaController {
  constructor(private readonly mfa: AdminMfaService) {}
  @Get() status(@Req() req: { user: Principal }) { return this.mfa.status(req.user); }
  @Post('setup') @HttpCode(200) setup(@Req() req: { user: Principal }) { return this.mfa.setup(req.user); }
  @Post('enable') @HttpCode(200)
  enable(@Req() req: { user: Principal }, @Body() body: { code?: unknown }) { return this.mfa.enable(req.user, String(body?.code ?? '').slice(0, 16)); }
  @Post('verify') @HttpCode(200)
  verify(@Req() req: { user: Principal }, @Body() body: { code?: unknown }) { return this.mfa.verify(req.user, String(body?.code ?? '').slice(0, 16)); }
}
