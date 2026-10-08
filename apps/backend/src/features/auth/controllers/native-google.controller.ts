import { Body, Controller, ForbiddenException, Header, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { NativeGoogleService } from '../services/native-google.service.js';
import { NativeGoogleDto, NativeGoogleStartDto } from '../dto/auth.dto.js';
import { SessionService } from '../security/session.service.js';
@Controller('auth/google/native')
export class NativeGoogleController {
  constructor(private readonly google: NativeGoogleService, private readonly sessions: SessionService) {}
  private async principal(request: Request) {
    if (request.header('X-Lens-Client') !== 'mobile' || request.header('Origin')) throw new ForbiddenException({ code: 'MOBILE_ONLY' });
    const bearer = request.header('Authorization');
    if (!bearer) return undefined;
    if (!bearer.startsWith('Bearer ')) throw new ForbiddenException();
    return this.sessions.authenticate(bearer.slice(7));
  }
  @Post('start') @Header('Cache-Control', 'no-store')
  async start(@Body() dto: NativeGoogleStartDto, @Req() request: Request) { return this.google.start(dto, await this.principal(request)); }
  @Post() @Header('Cache-Control', 'no-store')
  async complete(@Body() dto: NativeGoogleDto, @Req() request: Request) { return this.google.complete(dto, await this.principal(request)); }
}
