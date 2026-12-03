import { Body, Controller, Get, Param, Patch, Req, UseGuards } from '@nestjs/common';
import type { Principal } from '../../auth/security/session.service.js';
import { AccessTokenGuard } from '../../rbac/guards/access-token.guard.js';
import { Roles, RolesGuard } from '../../rbac/guards/roles.guard.js';
import { Role } from '../../rbac/enums/role.enum.js';
import { FeatureFlagsService } from '../services/feature-flags.service.js';
import { UpdateFlagDto } from '../dto/update-flag.dto.js';
import { AdminMfaGuard } from '../../platform-admin/mfa/admin-mfa.guard.js';

@Controller('admin/flags')
@UseGuards(AccessTokenGuard, RolesGuard, AdminMfaGuard)
export class AdminFlagsController {
  constructor(private readonly flags: FeatureFlagsService) {}
  @Get() @Roles(Role.Viewer, Role.Operator, Role.Owner)
  async list() { return { items: await this.flags.list() }; }
  @Patch(':key') @Roles(Role.Operator, Role.Owner)
  update(@Req() req: { user: Principal }, @Param('key') key: string, @Body() dto: UpdateFlagDto) {
    return this.flags.update(req.user.userId, key, dto);
  }
}
