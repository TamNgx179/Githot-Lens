import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { Principal } from '../auth/security/session.service.js';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import { CloudJobsService } from './cloud-jobs.service.js';
import { jobError } from './cloud-job.contract.js';
import { FeatureFlagGuard, RequireFlag, RequirePurposeFlag } from '../feature-flags/feature-flag.guard.js';

@Controller('document-jobs')
@UseGuards(AccessTokenGuard, FeatureFlagGuard)
export class CloudJobsController {
  constructor(private readonly jobs: CloudJobsService) {}
  @Get('capabilities') capabilities() { return this.jobs.capabilities(); }
  // Admin kill switches gate only new paid work; status/result/cancel/delete stay available (BR-22).
  @Post() @RequireFlag('cloudJobs') @RequirePurposeFlag() create(@Req() req: { user: Principal }, @Body() input: unknown) { return this.jobs.create(req.user.userId, input); }
  @Get() lookup(@Req() req: { user: Principal }, @Query('clientRequestId') requestId: string) { return this.jobs.lookup(req.user.userId, requestId); }
  @Get(':id') status(@Req() req: { user: Principal }, @Param('id') id: string) { return this.jobs.status(req.user.userId, id); }
  @Put(':id/input') upload(@Req() req: IncomingMessage & { user: Principal }, @Param('id') id: string, @Query('fileId') fileId: string) {
    if (req.headers['content-type']?.split(';')[0] !== 'application/octet-stream' || req.headers['content-encoding']) return jobError('JOB_INPUT_INVALID', 415);
    return this.jobs.upload(req.user.userId, id, fileId, req);
  }
  @Post(':id/submit') @RequireFlag('cloudJobs') @HttpCode(202) submit(@Req() req: { user: Principal }, @Param('id') id: string) { return this.jobs.submit(req.user.userId, id); }
  @Get(':id/result') result(@Req() req: { user: Principal }, @Param('id') id: string) { return this.jobs.result(req.user.userId, id); }
  @Post(':id/cancel') cancel(@Req() req: { user: Principal }, @Param('id') id: string) { return this.jobs.cancel(req.user.userId, id); }
  @Delete(':id') @HttpCode(202) remove(@Req() req: { user: Principal }, @Param('id') id: string) { return this.jobs.remove(req.user.userId, id); }
}
