import assert from 'node:assert/strict';
// Fixed loopback endpoint and synthetic account only; never output session tokens.
const origin = 'http://127.0.0.1:3000/v1';
async function call(path, method = 'GET', body, token) {
  const response = await fetch(origin + path, { method, signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', 'X-Lens-Client': 'mobile', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
let ready = false;
for (let attempt = 0; attempt < 20; attempt++) {
  try { ready = (await call('/health/readiness')).status === 200; } catch { /* service startup */ }
  if (ready) break;
  await new Promise(resolve => setTimeout(resolve, 1000));
}
assert(ready, 'Compose API must become ready before test timeout');
const email = `smoke-${crypto.randomUUID()}@lens.example`, password = 'LensSmoke2026!';
const created = await call('/auth/register', 'POST', { email, password });
assert.equal(created.status, 201);
const token = created.body.accessToken;
let deleted = false;
try {
  assert.equal((await call('/users/me', 'PATCH', { displayName: 'Synthetic smoke profile' }, token)).status, 200);
  assert.equal((await call('/users/me', 'DELETE', { currentPassword: 'wrong-password' }, token)).status, 401);
  assert.equal((await call('/users/me', 'GET', undefined, token)).status, 200);
  assert.equal((await call('/users/me', 'DELETE', { currentPassword: password }, token)).status, 200);
  deleted = true;
  assert.equal((await call('/users/me', 'GET', undefined, token)).status, 401);
  assert.equal((await call('/auth/refresh', 'POST', { refreshToken: created.body.refreshToken })).status, 401);
  assert.equal((await call('/auth/login', 'POST', { email, password })).status, 401);
  console.log('Compose API/DB smoke PASS: profile, invalid password, deletion, access/refresh revoked.');
} finally {
  if (!deleted) {
    const cleanup = await call('/users/me', 'DELETE', { currentPassword: password }, token);
    if (cleanup.status !== 200) console.error('Synthetic smoke account cleanup needs attention.');
  }
}
