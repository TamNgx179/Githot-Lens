import { Body, Controller, Post, Req, Res, UseGuards } from '@nestjs/common';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import type { Principal } from '../auth/security/session.service.js';
import { ChatService } from './chat.service.js';
import { startSse, writeSse, type SseResponse } from './chat-sse.js';
import { ChatStreamDto } from './dto/chat-stream.dto.js';
import { FeatureFlagGuard, RequireFlag } from '../feature-flags/feature-flag.guard.js';

@Controller('chat')
@UseGuards(AccessTokenGuard, FeatureFlagGuard)
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  /**
   * POST /v1/chat/stream. Validation, eligibility, quota and retrieval failures are plain HTTP
   * errors; once 200 is sent every outcome is an envelope frame ending in complete/error.
   * Client disconnect aborts the provider request (no orphaned generation).
   */
  @Post('stream') @RequireFlag('chat')
  async stream(@Req() req: { user: Principal }, @Res() res: SseResponse, @Body() dto: ChatStreamDto): Promise<void> {
    const controller = new AbortController();
    const abort = () => controller.abort(new Error('CLIENT_CLOSED'));
    res.on('close', abort);
    try {
      const session = await this.chat.open(req.user, dto, controller.signal);
      if (controller.signal.aborted) { session.dispose(); return; }
      startSse(res);
      const events = session.events();
      try {
        for await (const envelope of events) {
          if (!await writeSse(res, envelope)) { abort(); break; }
        }
      } finally {
        await events.return(undefined);
      }
      if (!res.writableEnded) res.end();
    } finally {
      res.off('close', abort);
    }
  }
}
