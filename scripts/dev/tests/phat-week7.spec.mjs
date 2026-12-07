import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SCENARIOS, createTrialPlan, summarizeTrials } from '../phat-trials.mjs';
import { parseDf, parseDockerStats, parseFree, parseSize, summarize, takeSample } from '../server-usage.mjs';
import { costReport, parsePrices, toCsv } from '../ai-cost-report.mjs';

const recorded = (row, status = 'passed', crashed = false) => ({
  ...row, status, crashed, build: 'test-build', device: 'test-device', observed: 'test observation', evidence: `fixture#${row.id}`,
});

test('trial plan: 33 sessions, each scenario once per device group', () => {
  const plan = createTrialPlan();
  assert.equal(plan.length, 33);
  assert.equal(new Set(plan.map(row => row.id)).size, 33);
  for (const scenario of SCENARIOS) {
    assert.deepEqual(plan.filter(row => row.scenario === scenario).map(row => row.deviceGroup), ['low', 'mid', 'high']);
  }
});

test('trial summary counts executed sessions, crashes per executed session and device groups', () => {
  const plan = createTrialPlan();
  assert.deepEqual(summarizeTrials([recorded(plan[0]), recorded(plan[1], 'failed', true), { ...recorded(plan[2], 'blocked'), crashed: null }]), {
    planned: 33, executed: 2, passed: 1, failed: 1, blocked: 1, pending: 30,
    executedByDeviceGroup: { low: 2, mid: 0, high: 0 }, crashes: 1, crashFreeRate: 0.5, acceptanceComplete: false,
  });
  assert.equal(summarizeTrials([]).crashFreeRate, null);
  assert.equal(summarizeTrials(plan.map(row => recorded(row))).acceptanceComplete, true);
});

test('trial summary rejects duplicates, missing crash flag and moved device groups', () => {
  const [first, second] = createTrialPlan().map(row => recorded(row));
  assert.throws(() => summarizeTrials([first, first]), /duplicate trial/);
  assert.throws(() => summarizeTrials([first, { ...second, evidence: first.evidence }]), /Duplicate evidence/);
  assert.throws(() => summarizeTrials([{ ...first, device: ' ' }]), /recorded/);
  assert.throws(() => summarizeTrials([{ ...first, crashed: null }]), /crashed/);
  assert.throws(() => summarizeTrials([{ ...first, deviceGroup: 'high' }]), /mismatched/);
});

const DOCKER = [
  '{"Name":"lens-backend-1","CPUPerc":"12.50%","MemUsage":"180.4MiB / 256MiB"}',
  '{"Name":"lens-mongo-1","CPUPerc":"1.10%","MemUsage":"1.2GiB / 3.8GiB"}',
].join('\n');
const FREE = `               total        used        free      shared  buff/cache   available
Mem:      4000000000  2000000000   500000000     1000000  1500000000  1900000000
Swap:     4294967296  2147483648  2147483648`;
const DF = `Filesystem        1B-blocks        Used   Available Use% Mounted on
/dev/vda1       30000000000 25500000000  4500000000  85% /`;

test('server usage parses docker stats, free and df', () => {
  assert.equal(parseSize('256MiB'), 256 * 1024 ** 2);
  assert.equal(parseSize('1.5GB'), 1.5e9);
  assert.equal(parseSize('n/a'), null);
  assert.deepEqual(parseDockerStats(DOCKER)[0], { name: 'lens-backend-1', cpuPercent: 12.5, memBytes: Math.round(180.4 * 1024 ** 2), memLimitBytes: 256 * 1024 ** 2 });
  assert.deepEqual(parseFree(FREE), { memTotal: 4e9, memAvailable: 1.9e9, swapTotal: 4294967296, swapUsed: 2147483648 });
  assert.deepEqual(parseDf(DF), { diskTotal: 3e10, diskUsed: 2.55e10, diskUsedPercent: 85 });
});

test('server usage sample only runs the four read-only commands', () => {
  const calls = [];
  const exec = (command, args) => {
    calls.push(`${command} ${args[0]}`);
    return { docker: args[0] === 'stats' ? DOCKER : 'r:a\nr:b\n', free: FREE, df: DF }[command];
  };
  const sample = takeSample({ repo: 'ghcr.io/x/githot-lens-backend', label: 'P01' }, exec, () => new Date('2026-12-08T01:00:00Z'));
  assert.deepEqual(calls, ['docker stats', 'free -b', 'df -B1', 'docker image']);
  assert.equal(sample.lensImages, 2);
  assert.equal(sample.label, 'P01');
});

test('server usage summary gives percentiles, host minimums and the 5-image limit', () => {
  const exec = (command, args) => ({ docker: args[0] === 'stats' ? DOCKER : 'a\nb\nc\nd\ne\nf\n', free: FREE, df: DF }[command]);
  const samples = [takeSample({ repo: 'r' }, exec), takeSample({}, exec)];
  const summary = summarize(samples);
  assert.equal(summary.samples, 2);
  assert.deepEqual(summary.containers['lens-backend-1'].cpuPercent, { p50: 12.5, p95: 12.5, max: 12.5 });
  assert.equal(summary.host.diskUsedPercentMax, 85);
  assert.equal(summary.host.memAvailableMiBMin, Math.round(1.9e9 / 1024 ** 2));
  assert.equal(summary.lensImagesMax, 6);
  assert.equal(summary.lensImagesWithinLimit, false);
  assert.equal(summarize([takeSample({}, exec)]).lensImagesWithinLimit, null);
  assert.throws(() => summarize([]), /No samples/);
});

const status = { ai: { usage: [
  { date: '2026-12-08', provider: 'gemini', model: 'g', calls: 10, completed: 9, usageMissing: 0, inputTokens: 1_000_000, outputTokens: 200_000,
    latencyMsSum: 1, embedBatches: 2, embedTexts: 30, errors: { TIMEOUT: 1 } },
  { date: '2026-12-08', provider: 'codex', model: 'c', calls: 5, completed: 5, usageMissing: 2, inputTokens: 900, outputTokens: 100,
    latencyMsSum: 1, embedBatches: 0, embedTexts: 0, errors: {} },
] } };
const prices = { source: 'https://ai.google.dev/pricing (đọc 08/12/2026)', currency: 'USD',
  models: { 'gemini/g': { inputPerMTok: 0.3, outputPerMTok: 2.5 }, 'codex/c': { plan: 'ChatGPT Plus' } } };

test('cost report prices per token, keeps plans at zero marginal cost and flags missing token counts', () => {
  const report = costReport(status, prices);
  assert.equal(report.rows[0].cost, 0.8);
  assert.equal(report.rows[1].cost, 0);
  assert.equal(report.rows[1].pricing, 'plan: ChatGPT Plus');
  assert.equal(report.total, 0.8);
  assert.equal(report.totalIsComplete, false);
  assert.match(toCsv(report), /^date,model,calls/);
  assert.match(toCsv(report), /gemini\/g,10,9,1000000,200000,0,30,TIMEOUT:1,0.8,per token,true/);
});

test('cost report refuses missing prices, sources or usage instead of reporting zero', () => {
  assert.throws(() => costReport(status, { ...prices, models: { 'gemini/g': prices.models['gemini/g'] } }), /No price for codex\/c/);
  assert.throws(() => parsePrices({ models: {} }), /source/);
  assert.throws(() => parsePrices({ source: 'x', models: { a: { inputPerMTok: -1, outputPerMTok: 1 } } }), /inputPerMTok/);
  assert.throws(() => costReport({ ai: { usage: null } }, prices), /usage missing/);
});
