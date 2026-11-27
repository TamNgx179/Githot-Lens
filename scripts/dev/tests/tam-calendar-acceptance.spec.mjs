import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { calendarCases, trialPlan, exportRun, scoreCalendar, summarizeTrials } from '../tam-calendar-acceptance.mjs';

const build = 'synthetic-unit-fixture';
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'lens-tam-acceptance-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const evidence = async name => {
    const bytes = Buffer.from(`Unit test evidence only: ${name}`);
    await writeFile(join(root, name), bytes);
    return { path: name, sha256: createHash('sha256').update(bytes).digest('hex') };
  };
  const calendar = await Promise.all(calendarCases().map(async c => ({ id: c.id, sourceType: c.sourceType, status: 'executed', build, environment: 'unit-fixture', observed: 'Synthetic scorer input; never a live result', provider: 'codex', model: 'fixture', actual: c.expected, wrote: true, confirmed: true, evidence: await evidence(c.id + '.txt') })));
  const trials = await Promise.all(trialPlan().map(async p => ({ ...p, status: 'passed', build, environment: 'unit-fixture', observed: 'Synthetic validator input', startedAt: '2026-12-01T01:00:00Z', endedAt: '2026-12-01T01:00:01Z', crashed: false, evidence: await evidence(p.id + '.txt') })));
  return { root, calendar, trials, options: { root, build } };
}

test('exports20 independent cases including10 image inputs and missing/all-day/overnight expectations', () => {
  const cases = calendarCases();
  assert.equal(cases.length, 20); assert.equal(new Set(cases.map(c => c.id)).size, 20);
  assert.equal(cases.filter(c => c.sourceType === 'image').length, 10);
  assert.deepEqual(cases[15].expected.missingFields, ['start', 'end']);
  assert.deepEqual(cases[16].expected.missingFields, ['date', 'endDate']);
  assert.equal(cases[17].expected.allDay, true);
  assert.equal(cases[19].expected.endDate, '2027-01-01');
});

test('writes ten PNGs, a pending sheet and30 pending trials without overwriting an existing run', async t => {
  const { root } = await fixture(t), run = join(root, 'export');
  await exportRun(run, build);
  const cases = JSON.parse(await readFile(join(run, 'cases.json'), 'utf8'));
  for (const c of cases.filter(c => c.image)) {
    const bytes = await readFile(join(run, c.image.path));
    assert.equal(bytes.subarray(1, 4).toString(), 'PNG');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), c.image.sha256);
  }
  const rows = JSON.parse(await readFile(join(run, 'calendar-results.json'), 'utf8'));
  const summary = await scoreCalendar(rows, { root: run, build });
  assert.equal(summary.executed, 0); assert.equal(summary.pending, 20); assert.equal(summary.acceptanceComplete, false);
  await assert.rejects(exportRun(run, build), { code: 'EEXIST' });
});

test('scores18/20 against expected fields and keeps denominator20', async t => {
  const { calendar, options } = await fixture(t);
  calendar[0].actual = { ...calendar[0].actual, date: '2026-02-30' };
  calendar[1].actual = { ...calendar[1].actual, title: 'Wrong' };
  const result = await scoreCalendar(calendar, options);
  assert.equal(result.correct, 18); assert.equal(result.accuracy, .9); assert.equal(result.acceptanceComplete, true);
  calendar[2].actual = null;
  assert.equal((await scoreCalendar(calendar, options)).acceptanceComplete, false);
});

test('refuses incomplete, duplicate, wrong-source and wrong-build calendar sheets', async t => {
  const { calendar, options } = await fixture(t);
  await assert.rejects(scoreCalendar(calendar.slice(1), options), /Exactly20/);
  for (const change of [{ id: calendar[1].id }, { sourceType: 'text' }, { build: 'other' }]) {
    const rows = structuredClone(calendar); Object.assign(rows[0], change);
    await assert.rejects(scoreCalendar(rows, options));
  }
});

test('rejects unconfirmed writes and fake provider, separates blocked from executed', async t => {
  const { calendar, options } = await fixture(t);
  calendar[0].confirmed = false;
  await assert.rejects(scoreCalendar(calendar, options), /Unconfirmed/);
  calendar[0].confirmed = true; calendar[0].provider = 'fake';
  await assert.rejects(scoreCalendar(calendar, options), /Real provider/);
  calendar[0].status = 'blocked';
  const result = await scoreCalendar(calendar, options);
  assert.equal(result.executed, 19); assert.equal(result.blocked, 1); assert.equal(result.acceptanceComplete, false);
});

test('rejects changed, nonexistent, duplicate and escaping evidence', async t => {
  const { calendar, options } = await fixture(t);
  for (const ref of [{ path: 'missing.txt', sha256: '0'.repeat(64) }, { ...calendar[0].evidence, sha256: '0'.repeat(64) }, calendar[1].evidence, { path: '../outside.txt', sha256: '0'.repeat(64) }]) {
    const rows = structuredClone(calendar); rows[0].evidence = ref;
    await assert.rejects(scoreCalendar(rows, options));
  }
});

test('validates30 distinct trial records and reports observed crash rate', async t => {
  const { trials, options } = await fixture(t);
  assert.equal((await summarizeTrials(trials, options)).acceptanceComplete, true);
  trials[0].crashed = true;
  await assert.rejects(summarizeTrials(trials, options), /crashed trial/);
  trials[0].status = 'failed';
  const result = await summarizeTrials(trials, options);
  assert.equal(result.crashes, 1); assert.equal(result.crashFreeRate, 29 / 30); assert.equal(result.acceptanceComplete, false);
});

test('pending/blocked trials are not executed sessions', async t => {
  const { trials, options } = await fixture(t);
  assert.equal((await summarizeTrials(trialPlan(), options)).executed, 0);
  trials[0].status = 'blocked';
  const result = await summarizeTrials(trials, options);
  assert.equal(result.executed, 29); assert.equal(result.blocked, 1); assert.equal(result.crashFreeRate, 1); assert.equal(result.acceptanceComplete, false);
});

test('refuses incomplete trials, other owners, duplicate IDs/evidence and invalid timestamps', async t => {
  const { trials, options } = await fixture(t);
  await assert.rejects(summarizeTrials(trials.slice(1), options), /Exactly30/);
  for (const change of [{ id: trials[1].id }, { owner: 'thanh' }, { scenario: 'other' }, { startedAt: 'invalid' }, { endedAt: trials[0].startedAt }, { observed: '' }, { evidence: trials[1].evidence }]) {
    const rows = structuredClone(trials); Object.assign(rows[0], change);
    await assert.rejects(summarizeTrials(rows, options));
  }
});

test('CLI runs through a junction and returns incomplete/error statuses instead of a silent success', async t => {
  const { root } = await fixture(t);
  const link = join(root, 'linked-dev');
  await symlink(fileURLToPath(new URL('../', import.meta.url)), link, process.platform === 'win32' ? 'junction' : 'dir');
  const script = join(link, 'tam-calendar-acceptance.mjs'), output = join(root, 'cli-run');
  const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(run('export', output, build).status, 0);
  const incomplete = run('calendar', join(output, 'calendar-results.json'), build);
  assert.equal(incomplete.status, 1); assert.equal(JSON.parse(incomplete.stdout).pending, 20);
  assert.equal(run('export', output, build).status, 2);
  assert.equal(run('invalid', join(output, 'trials.json'), build).status, 2);
});
