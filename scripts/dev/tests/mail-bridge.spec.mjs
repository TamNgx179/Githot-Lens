import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createMailBridge, extractTunnelUrl } from '../mail-bridge.mjs';

test('public bridge chặn API/method/query và không chuyển cookie/bearer', async () => {
  let hits = 0;
  const api = createServer((req, res) => {
    hits++;
    assert.equal(req.url, '/v1/auth/action');
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.end('Continue in Githot Lens');
  });
  await new Promise(resolve => api.listen(0, '127.0.0.1', resolve));
  const bridge = createMailBridge(api.address().port);
  await new Promise(resolve => bridge.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${bridge.address().port}`;
  try {
    for (const path of ['/v1/auth/register', '/v1/users/me', '/v1/auth/action?token=synthetic', '/v1/auth/action/']) assert.equal((await fetch(base + path)).status, 404);
    assert.equal((await fetch(base + '/v1/auth/action', { method: 'POST' })).status, 404);
    const response = await fetch(base + '/v1/auth/action', { headers: { Authorization: 'Bearer synthetic', Cookie: 'synthetic=1' } });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), 'Continue in Githot Lens');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('content-security-policy'), "default-src 'none'");
    assert.equal(hits, 1);
  } finally { bridge.closeAllConnections(); bridge.close(); api.closeAllConnections(); api.close(); }
});
test('backend không chạy thì bridge trả 502, không fake success', async () => {
  const probe = createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
  const bridge = createMailBridge(port); await new Promise(resolve => bridge.listen(0, '127.0.0.1', resolve));
  try { assert.equal((await fetch(`http://127.0.0.1:${bridge.address().port}/v1/auth/action`)).status, 502); }
  finally { bridge.closeAllConnections(); bridge.close(); }
});
test('chỉ nhận URL HTTPS thuộc trycloudflare', () => {
  assert.equal(extractTunnelUrl('URL https://example-mail.trycloudflare.com |'), 'https://example-mail.trycloudflare.com');
  for (const url of ['http://x.trycloudflare.com', 'https://x.trycloudflare.com.evil.test', 'https://evil.test']) assert.equal(extractTunnelUrl(url), null);
});
