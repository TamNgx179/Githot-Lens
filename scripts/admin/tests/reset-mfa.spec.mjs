import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs } from '../reset-mfa.mjs';

const base = ['--email', 'Ops@Example.com', '--by', 'Phat', '--reason', 'Lost phone'];
test('parses a complete reset request and stays a dry run without --confirm', () => {
  assert.deepEqual(parseArgs(base), { email: 'ops@example.com', by: 'Phat', reason: 'Lost phone' });
  assert.equal(parseArgs([...base, '--confirm']).confirm, true);
});
test('requires email, actor and a real reason; rejects unknown flags', () => {
  for (const argv of [[...base, '--role', 'owner'], ['--email'], base.slice(2), base.slice(0, 4), base.map(v => v === 'Lost phone' ? 'x' : v),
    ['--email', 'nope', '--by', 'a', '--reason', 'valid reason']])
    assert.throws(() => parseArgs(argv));
});
