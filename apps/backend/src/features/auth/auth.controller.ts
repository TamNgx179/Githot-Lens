import { Body, Controller, Post, Req, Res, UseGuards, BadRequestException, ForbiddenException, Header } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService } from './auth.service.js';
import { EmailDto, LoginDto, RegisterDto, GoogleLoginDto, TokenDto, RefreshDto, ResetPasswordDto, ChangePasswordDto } from './dto/auth.dto.js';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import { SessionService, ClientKind, Principal } from './security/session.service.js';
import { Configuration } from '../../infrastructure/config/configuration.module.js';
export const REFRESH_COOKIE = '__Secure-lens_refresh';
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly sessions: SessionService, private readonly config: Configuration) {}
  private client(request: Request): ClientKind {
    const client = request.header('X-Lens-Client');
    if (client !== 'mobile' && client !== 'web') throw new BadRequestException({ code: 'CLIENT_REQUIRED' });
    const origin = request.header('Origin');
    // Browser bắt buộc web mode + exact origin; không cho JS browser lấy raw refresh ở mobile endpoint.
    if ((client === 'web' && (!origin || !this.config.webOrigins.includes(origin))) || (client === 'mobile' && origin)) throw new ForbiddenException({ code: 'ORIGIN_FORBIDDEN' });
    return client;
  }
  private cookieOptions() {
    return { httpOnly: true, secure: true, sameSite: 'strict' as const, path: '/v1/auth' };
  }
  private clear(response: Response) { response.clearCookie(REFRESH_COOKIE, this.cookieOptions()); }
  private send(result: any, client: ClientKind, response: Response) {
    response.setHeader('Cache-Control', 'no-store');
    if (client === 'mobile') return result;
    response.cookie(REFRESH_COOKIE, result.refreshToken, { ...this.cookieOptions(), maxAge: this.config.refreshSeconds * 1000 });
    const { refreshToken: _secret, ...safe } = result;
    return safe;
  }
  private credential(dto: RefreshDto, request: Request, client: ClientKind) {
    if (client === 'web' && dto.refreshToken !== undefined) throw new BadRequestException({ code: 'COOKIE_ONLY' });
    const token = client === 'mobile' ? dto.refreshToken : request.cookies?.[REFRESH_COOKIE];
    if (typeof token !== 'string') throw new BadRequestException({ code: 'REFRESH_REQUIRED' });
    return token;
  }
  @Post('register') @Header('Cache-Control', 'no-store')
  async register(@Body() dto: RegisterDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const client = this.client(request); return this.send(await this.auth.register(dto, client), client, response);
  }
  @Post('resend-verification') @Header('Cache-Control', 'no-store')
  resend(@Body() dto: EmailDto, @Req() request: Request) { this.client(request); return this.auth.resendVerification(dto.email); }
  @Post('verify-email')
  verify(@Body() dto: TokenDto, @Req() request: Request) { this.client(request); return this.auth.verifyEmail(dto.token); }
  @Post('login')
  async login(@Body() dto: LoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const client = this.client(request); return this.send(await this.auth.login(dto, client), client, response);
  }
  @Post('google')
  async google(@Body() dto: GoogleLoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    if (!this.config.allowLegacyGoogleIdToken) throw new ForbiddenException({ code: 'GOOGLE_LEGACY_DISABLED' });
    const client = this.client(request); return this.send(await this.auth.googleLogin(dto.idToken, client), client, response);
  }
  @Post('forgot-password') @Header('Cache-Control', 'no-store')
  forgot(@Body() dto: EmailDto, @Req() request: Request) { this.client(request); return this.auth.forgotPassword(dto.email); }
  @Post('reset-password')
  reset(@Body() dto: ResetPasswordDto, @Req() request: Request) { this.client(request); return this.auth.resetPassword(dto); }
  @Post('refresh')
  async refresh(@Body() dto: RefreshDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const client = this.client(request);
    response.setHeader('Cache-Control', 'no-store');
    try { return this.send(await this.sessions.refresh(this.credential(dto, request, client), client), client, response); }
    catch (error: any) { if (client === 'web' && error.getStatus?.() === 401) this.clear(response); throw error; }
  }
  @Post('logout')
  async logout(@Body() dto: RefreshDto, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const client = this.client(request);
    const result = await this.sessions.logout(this.credential(dto, request, client), client);
    if (client === 'web') this.clear(response);
    return result;
  }
  @Post('logout-all') @UseGuards(AccessTokenGuard)
  async logoutAll(@Req() request: Request & { user: Principal }, @Res({ passthrough: true }) response: Response) {
    const client = this.client(request);
    const result = await this.sessions.logoutAll(request.user);
    if (client === 'web') this.clear(response);
    return result;
  }
  @Post('change-password') @UseGuards(AccessTokenGuard)
  async change(@Body() dto: ChangePasswordDto, @Req() request: Request & { user: Principal }, @Res({ passthrough: true }) response: Response) {
    const client = this.client(request);
    const result = await this.auth.changePassword(request.user, dto);
    if (client === 'web') this.clear(response);
    return result;
  }
}
