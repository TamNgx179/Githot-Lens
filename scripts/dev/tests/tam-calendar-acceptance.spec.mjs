import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm, symlink } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { calendarCases, trialPlan, exportRun, scoreCalendar, summarizeTrials, polishPlan, exportPolish, scorePolish } from '../tam-calendar-acceptance.mjs';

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

const apkSha256 = '1'.repeat(64);
async function polishFixture(t) {
  const { root, options } = await fixture(t);
  const run = { version: 1, profile: 'calendar-polish', build, apkSha256, results: await Promise.all(polishPlan().map(async row => {
    const proof = Buffer.from(`Synthetic validator proof only ${row.id}, not a live device observation`);
    await writeFile(join(root, row.id + '.txt'), proof);
    return { ...row, status: 'passed', build, apkSha256, environment: 'synthetic-validator-unit-fixture', observed: 'Validator input, not actual acceptance',
      startedAt: '2026-12-13T01:00:00Z', endedAt: '2026-12-13T01:00:01Z', wrote: false, confirmed: false,
      evidence: { path: row.id + '.txt', sha256: createHash('sha256').update(proof).digest('hex') } };
  })) };
  return { root, run, options: { ...options, apkSha256 } };
}

test('polish export starts12 pending cases, distinguishes proof types and preserves previous output', async t => {
  const { root } = await polishFixture(t), target = join(root, 'polish');
  await exportPolish(target, build, apkSha256);
  const run = JSON.parse(await readFile(join(target, 'polish-results.json'), 'utf8'));
  const result = await scorePolish(run, { root: target, build, apkSha256 });
  assert.equal(result.planned, 12); assert.equal(result.pending, 12); assert.equal(result.executed, 0);
  assert.equal(result.native.planned, 9); assert.equal(result.automated.planned, 3); assert.equal(result.acceptanceComplete, false);
  const before = await readFile(join(target, 'polish-results.json'));
  await assert.rejects(exportPolish(target, build, apkSha256), { code: 'EEXIST' });
  assert.deepEqual(await readFile(join(target, 'polish-results.json')), before);
  assert.equal(calendarCases().length, 20); assert.equal(trialPlan().length, 30);
});

test('polish validator keeps failed, blocked and pending out of successful acceptance without shrinking denominator', async t => {
  const { run, options } = await polishFixture(t);
  const complete = await scorePolish(run, options);
  assert.equal(complete.acceptanceComplete, true); assert.equal(complete.native.passed, 9); assert.equal(complete.automated.passed, 3);
  run.results[0].status = 'failed'; run.results[1].status = 'blocked'; run.results[2].status = 'pending';
  const result = await scorePolish(run, options);
  assert.equal(result.planned, 12); assert.equal(result.executed, 10); assert.equal(result.passed, 9);
  assert.equal(result.failed, 1); assert.equal(result.blocked, 1); assert.equal(result.pending, 1); assert.equal(result.acceptanceComplete, false);
});

test('polish refuses missing/duplicate scenarios, mismatched proof kinds and build/APK identities', async t => {
  const { run, options } = await polishFixture(t);
  for (const change of [{ id: run.results[1].id }, { scenario: 'unrelated' }, { proofKind: 'automated' }, { build: 'another-build' }, { apkSha256: '2'.repeat(64) }, { status: 'executed' }]) {
    const copy = structuredClone(run); Object.assign(copy.results[0], change);
    await assert.rejects(scorePolish(copy, options));
  }
  await assert.rejects(scorePolish({ ...run, results: run.results.slice(1) }, options));
  await assert.rejects(scorePolish({ ...run, apkSha256: '2'.repeat(64) }, options));
  await assert.rejects(scorePolish({ ...run, version: 2 }, options));
  await assert.rejects(scorePolish(run, { ...options, apkSha256: 'not-a-hash' }));
});

test('polish rejects changed/missing/reused evidence and identical proof copied to another filename', async t => {
  const { run, options, root } = await polishFixture(t);
  for (const evidence of [null, { path: 'missing', sha256: apkSha256 }, { ...run.results[0].evidence, sha256: apkSha256 }, run.results[1].evidence]) {
    const copy = structuredClone(run); copy.results[0].evidence = evidence;
    await assert.rejects(scorePolish(copy, options));
  }
  await writeFile(join(root, 'copied.txt'), await readFile(join(root, 'P02.txt')));
  run.results[0].evidence = { path: 'copied.txt', sha256: run.results[1].evidence.sha256 };
  await assert.rejects(scorePolish(run, options), /Duplicate polish evidence hash/);
});

test('polish resolves evidence paths before checking run containment, including directory junctions', async t => {
  const { run, root, options } = await polishFixture(t), outside = await mkdtemp(join(tmpdir(), 'lens-polish-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'proof.txt'), 'outside synthetic proof');
  await symlink(outside, join(root, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  run.results[0].evidence = { path: 'escape/proof.txt', sha256: createHash('sha256').update('outside synthetic proof').digest('hex') };
  await assert.rejects(scorePolish(run, options), /inside the run directory/);
});

test('polish rejects absent observation, invalid times and writes lacking confirmation', async t => {
  const { run, options } = await polishFixture(t);
  for (const change of [{ environment: '' }, { observed: '' }, { startedAt: 'today' }, { endedAt: run.results[0].startedAt },
    { wrote: true, confirmed: false }, { wrote: null }, { confirmed: null }]) {
    const copy = structuredClone(run); Object.assign(copy.results[0], change);
    await assert.rejects(scorePolish(copy, options));
  }
});

test('polish CLI distinguishes incomplete and malformed runs and leaves legacy trial route intact', async t => {
  const { root, run } = await polishFixture(t), target = join(root, 'cli-polish');
  const script = fileURLToPath(new URL('../tam-calendar-acceptance.mjs', import.meta.url));
  const cli = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(cli('polish-export', target, build, apkSha256).status, 0);
  const file = join(target, 'polish-results.json');
  const pending = cli('polish', file, build, apkSha256);
  assert.equal(pending.status, 1); assert.equal(JSON.parse(pending.stdout).pending, 12);
  assert.equal(cli('polish', file, build, 'bad-hash').status, 2);
  await writeFile(file, JSON.stringify({ ...run, results: [] }));
  assert.equal(cli('polish', file, build, apkSha256).status, 2);
});
