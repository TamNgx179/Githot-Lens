import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildReport, COLLECTOR, formatReport, usageRows } from '../quota-status.mjs';
import { costReport } from '../../dev/ai-cost-report.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const NOW = Date.parse('2026-12-13T10:00:00Z');
const OWNER = '665f1c2a9b1e4d0012345678';

const raw = (over = {}) => ({
  env: { AI_PROVIDER: 'codex', AI_PROVIDER_CALLS_PER_DAY: '300', AI_USER_CALLS_PER_DAY: '30', CODEX_MODEL: 'gpt-x' },
  usage: {
    '2026-12-13:codex:gpt-x': { calls: '12', completed: '11', inputTokens: '9000', outputTokens: '1500', latencyMsSum: '22000', usageMissing: '1', 'error:TIMEOUT': '1' },
    '2026-12-12:gemini:text-embedding-004': { embedBatches: '3', embedTexts: '40' },
    '2026-11-01:codex:gpt-x': { calls: '5' },
  },
  budget: [
    { scope: 'provider', provider: 'codex', model: 'gpt-x', used: 12, ttlMs: 3_600_000 },
    { scope: 'user', provider: 'codex', used: 30, ttlMs: 1000 },
    { scope: 'user', provider: 'codex', used: 4, ttlMs: 1000 },
  ],
  gates: [],
  ...over,
});

test('usage rows match the admin status shape and the requested day window', () => {
  const rows = usageRows(raw().usage, NOW, 7);
  assert.deepEqual(rows.map(r => `${r.date} ${r.provider}/${r.model}`), ['2026-12-13 codex/gpt-x', '2026-12-12 gemini/text-embedding-004']);
  assert.deepEqual(rows[0].errors, { TIMEOUT: 1 });
  assert.equal(rows[0].inputTokens, 9000);
  assert.equal(rows[1].embedTexts, 40);
  assert.equal(usageRows(raw().usage, NOW, 1).length, 1);
});

test('report summarizes today budget without owner ids and feeds the cost report', () => {
  const report = buildReport(raw(), { now: NOW });
  assert.deepEqual(report.ai.limits, { providerCallsPerDay: 300, userCallsPerDay: 30 });
  assert.deepEqual(report.ai.budgetToday.providers[0], { provider: 'codex', model: 'gpt-x', used: 12, limit: 300, percent: 4, resetInMinutes: 60 });
  assert.deepEqual(report.ai.budgetToday.users, { limit: 30, activeToday: 2, maxUsed: 30, atLimit: 1 });
  assert.deepEqual(report.alerts.map(a => a.code), ['USERS_AT_LIMIT', 'USAGE_MISSING']);
  assert.ok(!JSON.stringify(report).includes(OWNER));
  const cost = costReport(report, { source: 'test', models: { 'codex/gpt-x': { plan: 'ChatGPT' }, 'gemini/text-embedding-004': { inputPerMTok: 0, outputPerMTok: 0 } } });
  assert.equal(cost.rows.length, 2);
  assert.equal(cost.totalIsComplete, false);
});

test('warns on high provider budget, paused gates, provider quota errors and missing limits', () => {
  const report = buildReport(raw({
    env: { AI_PROVIDER: 'codex', AI_PROVIDER_CALLS_PER_DAY: '10', AI_USER_CALLS_PER_DAY: '0' },
    usage: { '2026-12-13:codex:gpt-x': { calls: '9', completed: '9', 'error:QUOTA_EXHAUSTED': '2' } },
    budget: [{ scope: 'provider', provider: 'codex', model: 'gpt-x', used: 9, ttlMs: 60_000 }],
    gates: [{ key: 'codex', until: Date.parse('2026-12-13T12:00:00Z'), reason: 'QUOTA_EXHAUSTED' }],
  }), { now: NOW });
  assert.deepEqual(report.alerts.map(a => a.code), ['BUDGET_UNSET', 'PROVIDER_BUDGET_HIGH', 'PROVIDER_PAUSED', 'PROVIDER_QUOTA_ERRORS']);
  assert.equal(report.ai.gates[0].blockedUntil, '2026-12-13T12:00:00.000Z');
  assert.match(formatReport(report), /\[warn\] PROVIDER_PAUSED: Cổng codex đang chặn \(QUOTA_EXHAUSTED\)/);
});

test('empty Redis is reported as no usage, not as an error', () => {
  const report = buildReport({ env: raw().env, usage: {}, budget: [], gates: [] }, { now: NOW });
  assert.equal(report.ai.usage.length, 0);
  assert.equal(report.alerts.length, 0);
  assert.match(formatReport(report), /không có lượt gọi AI nào/);
});

test('collector drops owner ids inside the container and reads only lens-ai keys', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quota-collector-'));
  try {
    mkdirSync(join(dir, 'node_modules', 'ioredis'), { recursive: true });
    // Fake ioredis with a fixed keyspace; records every key it is asked for.
    writeFileSync(join(dir, 'node_modules', 'ioredis', 'index.js'), `
      const data = {
        'lens-ai:usage:2026-12-13:codex:gpt-x': { calls: '2' },
        'lens-ai:budget:user:${OWNER}:codex': '2',
        'lens-ai:budget:provider:codex:gpt-x': '2',
        'lens-ai:gate:codex': JSON.stringify({ until: 1, reason: 'RATE_LIMITED' }),
      };
      module.exports = class { constructor(url) { if (url !== 'redis://fake') throw new Error('url'); }
        on() {} disconnect() {}
        async scan(cursor, _m, pattern) { if (pattern !== 'lens-ai:*') throw new Error('pattern'); return ['0', Object.keys(data)]; }
        async hgetall(key) { return data[key]; } async get(key) { return data[key]; } async pttl() { return 5000; } };`);
    const result = spawnSync(process.execPath, ['-'], { cwd: dir, input: COLLECTOR, encoding: 'utf8', env: { REDIS_URL: 'redis://fake', AI_PROVIDER: 'codex', CODEX_MODEL: 'gpt-x', JWT_ACCESS_SECRET: 'nope', PATH: process.env.PATH } });
    assert.equal(result.status, 0, result.stderr);
    assert.ok(!result.stdout.includes(OWNER));
    assert.ok(!result.stdout.includes('JWT') && !result.stdout.includes('redis://'));
    const out = JSON.parse(result.stdout);
    assert.deepEqual(out.env, { AI_PROVIDER: 'codex', CODEX_MODEL: 'gpt-x' });
    assert.deepEqual(out.budget.find(b => b.scope === 'user'), { scope: 'user', provider: 'codex', used: 2, ttlMs: 5000 });
    assert.deepEqual(out.gates, [{ key: 'codex', until: 1, reason: 'RATE_LIMITED' }]);
    assert.deepEqual(out.usage, { '2026-12-13:codex:gpt-x': { calls: '2' } });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI replays a raw file and --check fails only on warnings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quota-cli-'));
  try {
    const ok = join(dir, 'ok.json'), bad = join(dir, 'bad.json');
    writeFileSync(ok, JSON.stringify(raw()));
    writeFileSync(bad, JSON.stringify(raw({ gates: [{ key: 'codex', until: null, reason: 'QUOTA_EXHAUSTED' }] })));
    const run = file => spawnSync(process.execPath, [join(root, 'scripts/deploy/quota-status.mjs'), '--raw', file, '--now', '2026-12-13T10:00:00Z', '--check'], { encoding: 'utf8' });
    assert.equal(run(ok).status, 0);
    assert.equal(run(bad).status, 1);
    assert.equal(spawnSync(process.execPath, [join(root, 'scripts/deploy/quota-status.mjs')], { encoding: 'utf8' }).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
