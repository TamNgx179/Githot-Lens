import { Body, Controller, Delete, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import { Principal } from '../auth/security/session.service.js';
import { DeviceDto, InstallationDto } from './dto/device.dto.js';
import { NotificationInbox } from './notification-inbox.service.js';
import { NotificationsService } from './notifications.service.js';
@Controller('notifications')
@UseGuards(AccessTokenGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService, private readonly inbox: NotificationInbox) {}
  @Get('inbox') list(@Req() req: { user: Principal }, @Query('before') before?: string) {
    return this.inbox.list(req.user.userId, before);
  }
  @Post('inbox/:id/read') read(@Req() req: { user: Principal }, @Param('id') id: string) {
    return this.inbox.read(req.user.userId, id);
  }
  @Post('inbox/zalo/:draftId/read') readDraft(@Req() req: { user: Principal }, @Param('draftId') draftId: string) {
    return this.inbox.readDraft(req.user.userId, draftId);
  }
  @Post('inbox/jobs/:jobId/read') readJob(@Req() req: { user: Principal }, @Param('jobId') jobId: string) {
    return this.inbox.readJob(req.user.userId, jobId);
  }
  @Post('devices') register(
    @Req() req: { user: Principal },
    @Body() dto: DeviceDto,
  ) {
    return this.notifications.register(
      req.user.userId,
      dto,
      req.user.sessionId,
    );
  }
  @Delete('devices') remove(
    @Req() req: { user: Principal },
    @Body() dto: InstallationDto,
  ) {
    return this.notifications.remove(req.user.userId, dto.installationId);
  }
}
