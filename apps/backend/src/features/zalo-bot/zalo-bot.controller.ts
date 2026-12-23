import { Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Param, Post, Req, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import type { Principal } from '../auth/security/session.service.js';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import { ZaloBotService } from './zalo-bot.service.js';

type Authenticated = { user: Principal };
@Controller('zalo-bot')
@UseGuards(AccessTokenGuard)
export class ZaloBotController {
  constructor(private readonly bot: ZaloBotService) {}
  @Get('status') status(@Req() r: Authenticated) { return this.bot.status(r.user.userId); }
  @Post('link/preview') @HttpCode(200) preview(@Req() r: Authenticated, @Body() body: unknown) { return this.bot.previewLink(r.user.userId, body); }
  @Post('link') @HttpCode(204) link(@Req() r: Authenticated, @Body() body: unknown) { return this.bot.link(r.user.userId, body); }
  @Delete('link') @HttpCode(204) unlink(@Req() r: Authenticated) { return this.bot.unlink(r.user.userId); }
  @Get('drafts') drafts(@Req() r: Authenticated) { return this.bot.listDrafts(r.user.userId); }
  @Delete('drafts/:id') @HttpCode(204) deleteDraft(@Req() r: Authenticated, @Param('id') id: string) { return this.bot.deleteDraft(r.user.userId, id); }
}

@Controller('integrations/zalo')
export class ZaloWebhookController {
  constructor(private readonly bot: ZaloBotService) {}
  /** The secret is also checked before the body is parsed, see zalo-webhook.middleware.ts. */
  @Post('webhook') @HttpCode(200)
  async receive(@Headers('x-bot-api-secret-token') secret: unknown, @Body() body: unknown) {
    if (!this.bot.config.webhookReady()) throw new NotFoundException();
    if (!this.bot.config.verifySecret(secret)) throw new ForbiddenException({ code: 'FORBIDDEN' });
    try { await this.bot.receive(body); } catch { throw new ServiceUnavailableException({ code: 'WEBHOOK_UNAVAILABLE' }); }
    return { message: 'Success' };
  }
}
