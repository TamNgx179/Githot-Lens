import { Body, Controller, Get, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import type { Principal } from '../../auth/security/session.service.js';
import { AccessTokenGuard } from '../../rbac/guards/access-token.guard.js';
import { Roles, RolesGuard } from '../../rbac/guards/roles.guard.js';
import { Role } from '../../rbac/enums/role.enum.js';
import { CreateReportDto, TriageReportDto } from '../dto/create-report.dto.js';
import { ReportsService } from '../services/reports.service.js';
import { AdminMfaGuard } from '../../platform-admin/mfa/admin-mfa.guard.js';

/** POST /v1/reports: receipt for the excerpt the user chose. Not behind a feature flag: reporting must stay available. */
@Controller('reports')
@UseGuards(AccessTokenGuard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}
  @Post() create(@Req() req: { user: Principal }, @Body() dto: CreateReportDto) { return this.reports.create(req.user.userId, dto); }
}

@Controller('admin/reports')
@UseGuards(AccessTokenGuard, RolesGuard, AdminMfaGuard)
export class AdminReportsController {
  constructor(private readonly reports: ReportsService) {}
  @Get() @Roles(Role.Viewer, Role.Operator, Role.Owner)
  list(@Query('status') status?: string, @Query('before') before?: string, @Query('limit') limit?: string) {
    return this.reports.list(status, before || undefined, Number(limit) || 30);
  }
  @Patch(':id') @Roles(Role.Operator, Role.Owner)
  triage(@Req() req: { user: Principal }, @Param('id') id: string, @Body() dto: TriageReportDto) {
    return this.reports.triage(req.user.userId, id, dto);
  }
}
