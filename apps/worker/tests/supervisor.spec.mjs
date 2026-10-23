import { test } from 'node:test';
import assert from 'node:assert/strict';
import { supervise } from '../src/supervisor.mjs';
test('blocked real consumer event loop is stopped with finite replacement budget', { timeout: 15000 }, async () => {
  const start = performance.now();
  const code = await supervise(new URL('./fixtures/hanging-consumer.mjs', import.meta.url), { startupMs: 1000, silenceMs: 100, drainMs: 100, checkMs: 20, replacements: 1, delayMs: 10 });
  assert.equal(code, 1); assert.ok(performance.now() - start < 14000);
});
test('unexpected exit has bounded replacements rather than restart loop', { timeout: 10000 }, async () => {
  const trace = [];
  assert.equal(await supervise(new URL('./fixtures/exiting-consumer.mjs', import.meta.url), { replacements: 1, checkMs: 20, delayMs: 10, onTransition: event => trace.push(event) }), 1);
  assert.deepEqual(trace, ['started', 'closed', 'started', 'closed']);
});
test('normal supervisor shutdown drains old child and never starts a replacement', { timeout: 10000 }, async () => {
  const trace = [];
  const timer = setTimeout(() => process.emit('SIGTERM'), 250);
  try {
    assert.equal(await supervise(new URL('./fixtures/healthy-consumer.mjs', import.meta.url), { replacements: 3, drainMs: 100, checkMs: 20, onTransition: event => trace.push(event) }), 0);
    assert.deepEqual(trace, ['started', 'closed']);
  } finally { clearTimeout(timer); }
});
