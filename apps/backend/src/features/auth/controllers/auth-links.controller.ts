import { Body, Controller, Get, Header, Post, Query, Req, Res, ForbiddenException, BadRequestException } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { BrowserOAuthService } from '../services/browser-oauth.service.js';
import { OAuthExchangeDto, OAuthStartDto } from '../dto/auth.dto.js';
import { SessionService } from '../security/session.service.js';
@Controller('auth')
export class AuthLinksController {
  constructor(private readonly oauth: BrowserOAuthService, private readonly sessions: SessionService) {}
  private mobile(request: Request) {
    if (request.header('X-Lens-Client') !== 'mobile' || request.header('Origin')) throw new ForbiddenException({ code: 'MOBILE_ONLY' });
  }
  private async principal(request: Request) {
    const authorization = request.header('Authorization');
    if (!authorization) return undefined;
    if (!authorization.startsWith('Bearer ')) throw new ForbiddenException();
    return this.sessions.authenticate(authorization.slice(7));
  }
  @Post('google/start') @Header('Cache-Control', 'no-store')
  async start(@Body() dto: OAuthStartDto, @Req() request: Request) {
    this.mobile(request); return this.oauth.start(dto, await this.principal(request));
  }
  @Post('google/exchange') @Header('Cache-Control', 'no-store')
  async exchange(@Body() dto: OAuthExchangeDto, @Req() request: Request) {
    this.mobile(request); return this.oauth.exchange(dto, await this.principal(request));
  }
  @Get('google/callback')
  async callback(@Query('state') state: unknown, @Query('code') code: unknown, @Query('error') error: unknown, @Res() response: Response) {
    if (typeof state !== 'string' || (code !== undefined && typeof code !== 'string') || (error !== undefined && typeof error !== 'string')) throw new BadRequestException({ code: 'OAUTH_CALLBACK_INVALID' });
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('Referrer-Policy', 'no-referrer');
    response.redirect(302, await this.oauth.callback(state, code as string | undefined, error as string | undefined));
  }
  @Get('action')
  action(@Res() response: Response) {
    response.setHeader('Cache-Control', 'no-store'); response.setHeader('Referrer-Policy', 'no-referrer');
    // HTML không nhúng query/token. Fragment chỉ đọc tại browser, không vào BE/access log.
    const script = `const p=new URLSearchParams(location.hash.slice(1));const t=p.get('token');const a=p.get('purpose');history.replaceState(null,'',location.pathname);if(t&&/^[A-Za-z0-9_-]{43}$/.test(t)&&['verify-email','reset-password'].includes(a)){const u='githotlens://auth/action#'+new URLSearchParams({purpose:a,token:t});document.getElementById('open').href=u;}else{document.getElementById('message').textContent='This link is invalid or missing a code.';}`;
    // CSP hash tạo từ chính script, không allow unsafe-inline.
    response.setHeader('Content-Security-Policy', `default-src 'none'; script-src 'sha256-${hashScript(script)}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
    response.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Githot Lens — Account</title><body><h1>Continue in Githot Lens</h1><p id="message">Tap to open the app. If it is not installed, install the development build and reopen this link.</p><a id="open">Open Githot Lens</a><script>${script}</script></body></html>`);
  }
}
const hashScript = (script: string) => createHash('sha256').update(script).digest('base64');
