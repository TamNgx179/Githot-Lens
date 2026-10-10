import { Body, Controller, Delete, Get, Patch, Req, Res, UseGuards, ForbiddenException } from '@nestjs/common';
import { UpdateProfileDto } from './dto/update-profile.dto.js';
import { UsersService } from './users.service.js';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import { Principal } from '../auth/security/session.service.js';
import { AuthService } from '../auth/auth.service.js';
import { DeleteAccountDto } from '../auth/dto/auth.dto.js';
import { Configuration } from '../../infrastructure/config/configuration.module.js';
import { REFRESH_COOKIE } from '../auth/auth.controller.js';
import type { Request, Response } from 'express';
@Controller('users')
@UseGuards(AccessTokenGuard)
export class UsersController {
  constructor(private readonly users: UsersService, private readonly auth: AuthService, private readonly config: Configuration) {}
  @Get('me') me(@Req() request: { user: Principal }) { return this.users.me(request.user.userId); }
  @Patch('me') update(@Body() dto: UpdateProfileDto, @Req() request: { user: Principal }) { return this.users.update(request.user.userId, dto); }
  @Delete('me') async deleteMe(@Body() dto: DeleteAccountDto, @Req() request: Request & { user: Principal }, @Res({ passthrough: true }) response: Response) {
    const origin = request.header('Origin');
    if (origin && !this.config.webOrigins.includes(origin)) throw new ForbiddenException({ code: 'ORIGIN_FORBIDDEN' });
    const result = await this.auth.deleteAccount(request.user, dto);
    response.clearCookie(REFRESH_COOKIE, { httpOnly: true, secure: true, sameSite: 'strict', path: '/v1/auth' });
    response.setHeader('Cache-Control', 'no-store');
    return result;
  }
}
