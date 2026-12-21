import express from 'express';
import { AppUpdatesService } from './app-updates.service.js';

const page = (version?: string, href?: string) => `<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Tải Githot Lens</title><style>body{margin:0;background:#fff8f2;color:#252525;font:16px/1.6 system-ui,sans-serif}main{max-width:520px;margin:10vh auto;padding:32px;background:white;border-radius:28px;box-shadow:0 12px 32px #57391e18}h1{font-size:32px;margin:0}a{display:inline-block;background:#aa4c09;color:white;border-radius:20px;padding:12px 24px;text-decoration:none;font-weight:600}small{color:#655b53}@media(max-width:600px){main{margin:24px 16px;padding:24px}}</style><main><h1>Githot Lens</h1><p>Trò chuyện, tài liệu và lịch trong một ứng dụng.</p>${href ? `<a href="${href}">Tải APK ${version}</a><p><small>Android sẽ hỏi xác nhận cài đặt. Cài đè bản Lens tương thích để giữ dữ liệu, không cần gỡ ứng dụng.</small></p>` : '<p>Bản tải đang được chuẩn bị. Bạn hãy quay lại sau.</p>'}<small>Chỉ dành cho Android.</small></main></html>`;

/** Mounted without the API prefix. Exact routes only, never a directory/static file browser. */
export function mountAppUpdates(app: { use(path: string, ...handlers: express.RequestHandler[]): unknown }, directory: string) {
  const service = new AppUpdatesService(directory);
  app.use('/download', async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (!['GET', 'HEAD'].includes(req.method)) { res.status(405).set('Allow', 'GET, HEAD').end(); return; }
    const path = req.path;
    if (path !== '/' && path !== '/latest.json' && !/^\/apk\/\d+-[a-f0-9]{64}\.apk$/.test(path)) { res.status(404).end(); return; }
    let current;
    try { current = await service.latest(); } catch {
      if (path === '/') { res.type('html').send(page()); return; }
      res.status(503).json({ code: 'ANDROID_RELEASE_UNAVAILABLE' }); return;
    }
    const artifactPath = new URL(current.release.apkUrl).pathname;
    if (path === '/') { res.type('html').send(page(current.release.versionName, artifactPath)); return; }
    if (path === '/latest.json') { res.json(current.release); return; }
    if (`/download${path}` !== artifactPath) { res.status(404).end(); return; }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Content-Disposition', `attachment; filename="Githot-Lens-${current.release.versionName}-code${current.release.versionCode}.apk"`);
    res.type('application/vnd.android.package-archive');
    res.sendFile(current.file, error => { if (error && !res.headersSent) res.status(503).end(); });
  });
}
