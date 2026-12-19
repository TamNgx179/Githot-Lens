import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPublicPolicies, policyOrigin } from '../public-policy-check.mjs';

const origin = 'https://api.lens.githot.io.vn';
const pages = '<html><h1>Githot Lens</h1><a href="mailto:minhtam1792005@gmail.com">Request deletion</a></html>';
function response(name) {
  return name === 'links' ? Response.json({ privacyUrl: origin + '/v1/public/privacy', deletionUrl: origin + '/v1/public/account-deletion' })
    : new Response(pages, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}
test('passes exact configured built-in pages with three anonymous read-only requests', async () => {
  const calls = [];
  const result = await checkPublicPolicies(origin, async (url, options) => {
    calls.push({ url, options });
    return response(url.endsWith('account-links') ? 'links' : 'page');
  });
  assert.equal(result.passed, true);
  assert.equal(calls.length, 3);
  for (const { options } of calls) {
    assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'manual'); assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Authorization, undefined); assert.equal(options.body, undefined);
  }
});
test('rejects unsafe or identifying origins before making any request', async () => {
  for (const value of ['http://api.lens.vn', origin + '/login', origin + '?token=private', 'https://u:p@api.lens.vn',
    'https://127.0.0.1', 'https://localhost', 'https://api.example', 'https://api.lens.vn:444', origin + '#private']) {
    let count = 0;
    await assert.rejects(checkPublicPolicies(value, async () => { count++; })); assert.equal(count, 0);
  }
  assert.equal(policyOrigin(origin + '/'), origin);
});
test('null links never pass even when public HTML routes are healthy', async () => {
  const result = await checkPublicPolicies(origin, async url => url.endsWith('account-links') ? Response.json({ privacyUrl: null, deletionUrl: null }) : response('page'));
  assert.equal(result.passed, false); assert.deepEqual(result.issues, ['links:NOT_CONFIGURED_FOR_BUNDLED_PAGES']);
  assert.deepEqual(result.checks, ['privacy', 'deletion']);
});
test('HTTP redirects, wrong content type, login HTML and missing request channel fail', async () => {
  for (const bad of [() => new Response('', { status: 302, headers: { Location: '/login' } }),
    () => new Response(pages), () => new Response('<html>Sign in</html>', { headers: { 'Content-Type': 'text/html' } }),
    () => new Response('<html>Githot Lens minhtam1792005@gmail.com</html>', { headers: { 'Content-Type': 'text/html' } })]) {
    const result = await checkPublicPolicies(origin, async url => url.endsWith('account-links') ? response('links') : bad());
    assert.equal(result.passed, false);
  }
});
test('network errors and malformed JSON fail without exposing provider content', async () => {
  for (const request of [async () => { throw new Error('private diagnostic'); }, async () => new Response('{private diagnostic', { headers: { 'Content-Type': 'application/json' } })]) {
    const result = await checkPublicPolicies(origin, request);
    assert.equal(result.passed, false); assert.doesNotMatch(JSON.stringify(result), /private diagnostic/);
  }
});
test('oversized responses are bounded and never become passing pages', async () => {
  const result = await checkPublicPolicies(origin, async url => url.endsWith('account-links') ? response('links')
    : new Response('x'.repeat(262145), { headers: { 'Content-Type': 'text/html' } }));
  assert.equal(result.passed, false); assert.equal(result.issues.length, 2);
});
