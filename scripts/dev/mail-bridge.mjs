import { createServer, request } from 'node:http';

// Chỉ chuyển trang HTML tĩnh. Không đưa API, bearer, cookie hoặc query lên tunnel.
export function createMailBridge(apiPort) {
  return createServer((incoming, outgoing) => {
    outgoing.setHeader('Cache-Control', 'no-store');
    if (incoming.method !== 'GET' || incoming.url !== '/v1/auth/action') {
      outgoing.writeHead(404); outgoing.end('Not found'); return;
    }
    const upstream = request({ hostname: '127.0.0.1', port: apiPort, path: '/v1/auth/action', method: 'GET', timeout: 8000 }, response => {
      for (const name of ['content-type', 'content-security-policy', 'referrer-policy', 'cache-control']) {
        if (response.headers[name]) outgoing.setHeader(name, response.headers[name]);
      }
      outgoing.writeHead(response.statusCode || 502);
      response.pipe(outgoing);
      response.on('error', () => outgoing.destroy());
    });
    upstream.on('timeout', () => upstream.destroy());
    upstream.on('error', () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end('Local backend unavailable'); });
    outgoing.on('close', () => upstream.destroy());
    upstream.end();
  });
}

export function extractTunnelUrl(log) {
  return log.match(/https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com(?=[\s|/]|$)/)?.[0] || null;
}
