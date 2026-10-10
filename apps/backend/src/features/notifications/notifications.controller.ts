import { Body, Controller, Delete, Post, Req, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import { Principal } from '../auth/security/session.service.js';
import { DeviceDto, InstallationDto } from './dto/device.dto.js';
import { NotificationsService } from './notifications.service.js';
@Controller('notifications')
@UseGuards(AccessTokenGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}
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
