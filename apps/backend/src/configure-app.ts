import { INestApplication, ValidationPipe } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import rateLimit, { MemoryStore } from 'express-rate-limit';
import { Configuration } from './infrastructure/config/configuration.module.js';
import { json } from 'express';
import { mountAdminUi } from './features/platform-admin/admin-static.js';
import { mountZaloWebhook } from './features/zalo-bot/zalo-webhook.middleware.js';
export function configureApp(app: INestApplication, config: Configuration) {
  app.setGlobalPrefix('v1');
  // Behind Caddy the socket peer is the proxy; without this every client shares one auth rate-limit bucket.
  if (config.trustProxyHops) (app.getHttpAdapter().getInstance() as { set(key: string, value: unknown): void }).set('trust proxy', config.trustProxyHops);
  mountZaloWebhook(app);
  app.use(json({ limit: '256kb' }));
  app.use(cookieParser());
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  app.enableCors({ origin: config.webOrigins, credentials: true, methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization', 'X-Lens-Client'] });
  app.use('/v1/document-jobs', (_request: unknown, response: any, next: () => void) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  app.use('/v1/chat', (_request: unknown, response: any, next: () => void) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  app.use('/v1/users', (_request: unknown, response: any, next: () => void) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  app.use('/v1/zalo-bot', (_request: unknown, response: any, next: () => void) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  app.use('/v1/calendar', (_request: unknown, response: any, next: () => void) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  const authRateLimitStore = new MemoryStore();
  app.use('/v1/auth', rateLimit({ store: authRateLimitStore, windowMs: 15 * 60000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { code: 'AUTH_RATE_LIMIT', message: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' } }));
  // Không ghi body/header token/password vào log; limiter local cần shared/perimeter nếu scale API.
  app.use('/v1/auth', (_request: unknown, response: any, next: () => void) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  // Admin web (Phát): static build only, opt-in; all data still behind /v1/admin RBAC.
  mountAdminUi(app);
  app.enableShutdownHooks();
  return { authRateLimitStore }; // DI/test lifecycle; không có endpoint reset hoặc bỏ limiter.
}
