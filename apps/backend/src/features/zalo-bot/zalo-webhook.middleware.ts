import type { INestApplication } from '@nestjs/common';
import { json } from 'express';
import { ZaloBotConfig } from './zalo-bot.config.js';

/** Must be mounted before the global JSON parser: unauthenticated bodies are never read. */
export function mountZaloWebhook(app: INestApplication) {
  let config: ZaloBotConfig | undefined;
  try { config = app.get(ZaloBotConfig, { strict: false }); } catch { return; }
  const path = '/v1/integrations/zalo/webhook';
  app.use(path, (request: any, response: any, next: () => void) => {
    response.setHeader('Cache-Control', 'no-store');
    if (!config!.webhookReady()) return response.status(404).json({ code: 'NOT_FOUND' });
    if (!config!.verifySecret(request.headers['x-bot-api-secret-token'])) return response.status(403).json({ code: 'FORBIDDEN' });
    next();
  });
  app.use(path, json({ limit: '32kb' }));
}
