import test from 'node:test';
import assert from 'node:assert/strict';
import { nextRoles, parseArgs } from '../grant-role.mjs';

const base = ['--email', 'Ops@Example.com', '--role', 'operator', '--by', 'Phat', '--reason', 'Week 4 demo'];
test('parses a complete request and stays a dry run without --confirm', () => {
  assert.deepEqual(parseArgs(base), { action: 'grant', email: 'ops@example.com', role: 'operator', by: 'Phat', reason: 'Week 4 demo' });
  assert.equal(parseArgs([...base, '--confirm']).confirm, true);
  assert.equal(parseArgs([...base, '--revoke']).action, 'revoke');
});
test('rejects unknown flags, missing values, non-admin roles and missing reason/actor', () => {
  for (const argv of [[...base, '--force'], ['--email'], base.map(v => v === 'operator' ? 'user' : v), base.slice(0, 6), base.map(v => v === 'Week 4 demo' ? 'x' : v),
    ['--email', 'not-an-email', '--role', 'viewer', '--by', 'a', '--reason', 'valid reason']])
    assert.throws(() => parseArgs(argv));
});
test('admin roles are exclusive and user is always kept', () => {
  assert.deepEqual(nextRoles(['user', 'viewer'], 'grant', 'owner'), ['user', 'owner']);
  assert.deepEqual(nextRoles(['user', 'operator'], 'revoke', 'operator'), ['user']);
  assert.deepEqual(nextRoles(undefined, 'grant', 'viewer'), ['user', 'viewer']);
});
