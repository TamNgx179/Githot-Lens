import express from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

type Use = { use(path: string, ...handlers: express.RequestHandler[]): unknown };

/** Strict CSP is possible because the Vite build has no inline script/style. */
export const ADMIN_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; " +
  "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/**
 * Serves the admin static build at /admin/ on the API origin, so the existing web session (exact
 * origin + httpOnly refresh cookie) works. Off unless LENS_ADMIN_UI=true; WEB_ORIGINS must contain
 * this HTTPS origin. Static files only: every admin action still goes through RBAC on /v1/admin.
 */
export function mountAdminUi(app: Use, env: NodeJS.ProcessEnv = process.env) {
  if (env.LENS_ADMIN_UI !== 'true') return false;
  const dir = resolve(env.LENS_ADMIN_UI_DIR || 'apps/admin/dist');
  if (!existsSync(join(dir, 'index.html'))) throw new Error('LENS_ADMIN_UI=true nhưng không có bản build admin (LENS_ADMIN_UI_DIR).');
  app.use('/admin', (_request, response, next) => {
    response.setHeader('Content-Security-Policy', ADMIN_CSP);
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  }, express.static(dir, {
    index: 'index.html', dotfiles: 'deny', redirect: true,
    setHeaders: (response, path) => response.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-store'),
  }));
  return true;
}
