import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = name => fileURLToPath(new URL(`../${name}.mjs`, import.meta.url));

function run(name, ...args) {
  const result = spawnSync(process.execPath, [script(name), ...args], {
    encoding: 'utf8',
    timeout: 10_000,
    windowsHide: true,
  });
  assert.ifError(result.error);
  return result;
}

async function workspace(t) {
  const output = await mkdtemp(join(tmpdir(), 'lens-qa-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  return output;
}

async function json(path) {
  return JSON.parse(await readFile(path, 'utf8'));
}

async function save(path, value) {
  await writeFile(path, JSON.stringify(value), 'utf8');
}

const trials = 'thanh-trials';
const rag = 'rag-eval';

test('trial CLI preserves recorded evidence when export targets an existing path', async t => {
  const output = await workspace(t);
  const path = join(output, 'first set.json');
  assert.equal(run(trials, 'export', path).status, 0);
  const plan = await json(path);
  assert.equal(plan.length, 33);
  Object.assign(plan[0], {
    status: 'passed',
    build: 'synthetic-debug',
    environment: 'test emulator',
    observed: 'One approved request was sent.',
    evidence: 'trace.json#T01',
  });
  await save(path, plan);

  const duplicate = run(trials, 'export', path);
  assert.equal(duplicate.status, 2);
  assert.match(duplicate.stderr, /EEXIST/);
  assert.deepEqual(await json(path), plan);

  const report = run(trials, 'summarize', path);
  assert.equal(report.status, 1);
  assert.deepEqual(JSON.parse(report.stdout), {
    planned: 33,
    executed: 1,
    passed: 1,
    failed: 0,
    blocked: 0,
    pending: 32,
    acceptanceComplete: false,
  });
});

test('trial CLI distinguishes passed, failed and blocked evidence in a complete ledger', async t => {
  const output = await workspace(t);
  const path = join(output, 'trial-results.json');
  assert.equal(run(trials, 'export', path).status, 0);
  const original = await json(path);
  const records = original.map(row => ({
    ...row,
    status: 'passed',
    build: 'synthetic-debug',
    environment: 'test emulator',
    observed: `Verified ${row.scenario}`,
    evidence: `trace.json#${row.id}`,
  }));
  await save(path, records);

  const accepted = run(trials, 'summarize', path);
  assert.equal(accepted.status, 0);
  assert.equal(JSON.parse(accepted.stdout).acceptanceComplete, true);

  records[0].status = 'failed';
  records[1].status = 'blocked';
  await save(path, records);
  const incomplete = run(trials, 'summarize', path);
  assert.equal(incomplete.status, 1);
  assert.deepEqual(JSON.parse(incomplete.stdout), {
    planned: 33,
    executed: 32,
    passed: 31,
    failed: 1,
    blocked: 1,
    pending: 0,
    acceptanceComplete: false,
  });
});

test('trial CLI rejects malformed JSON and copied evidence without emitting a summary', async t => {
  const output = await workspace(t);
  const path = join(output, 'bad-results.json');

  await writeFile(path, '{', 'utf8');
  const invalid = run(trials, 'summarize', path);
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, '');
  assert.ok(invalid.stderr);

  const path2 = join(output, 'duplicate.json');
  assert.equal(run(trials, 'export', path2).status, 0);
  const plan = await json(path2);
  for (const row of plan.slice(0, 2)) {
    Object.assign(row, {
      status: 'passed', build: 'synthetic', environment: 'emulator',
      observed: 'verified', evidence: 'same trace',
    });
  }
  await save(path2, plan);
  const duplicate = run(trials, 'summarize', path2);
  assert.equal(duplicate.status, 2);
  assert.match(duplicate.stderr, /Duplicate evidence reference: T02/);
  assert.equal(duplicate.stdout, '');
});

test('RAG CLI rejects missing rows without writing an output CSV', async t => {
  const output = await workspace(t);
  const path = join(output, 'rag-eval-v1-results.json');
  const csv = join(output, 'rag-report.csv');
  const exported = run(rag, 'export', output);
  assert.equal(exported.status, 0, exported.stderr);
  const result = await json(path);
  Object.assign(result.run, { date: '2026-11-22', build: 'synthetic', model: 'fake', documentPages: 3 });
  result.outcomes = result.outcomes.slice(1).map(({ id }) => ({ id, status: 'insufficient_sources' }));
  await save(path, result);

  const scored = run(rag, 'score', path, csv);
  assert.equal(scored.status, 2);
  assert.match(scored.stderr, /Missing outcomes: q01/);
  await assert.rejects(readFile(csv), { code: 'ENOENT' });
});

test('RAG CLI emits a failed report with transport error codes for a complete sheet', async t => {
  const output = await workspace(t);
  const path = join(output, 'rag-eval-v1-results.json');
  const csv = join(output, 'report with spaces.csv');
  assert.equal(run(rag, 'export', output).status, 0);
  const result = await json(path);
  Object.assign(result.run, { date: '2026-11-22', build: 'synthetic', model: 'fake', documentPages: 3 });
  result.outcomes = result.outcomes.map(({ id }) => id === 'q16'
    ? { id, status: 'request_failed', errorCode: 'TIMEOUT' }
    : { id, status: 'insufficient_sources' });
  await save(path, result);

  const scored = run(rag, 'score', path, csv);
  assert.equal(scored.status, 1);
  assert.match(scored.stdout, /Insufficient sources: 4\/5/);
  assert.match(scored.stdout, /q16: request_failed/);
  assert.match(scored.stdout, /AC-16 retrieval part: FAIL/);

  const report = await readFile(csv, 'utf8');
  const lines = report.trimEnd().split('\n');
  assert.equal(lines.length, 21);
  assert.equal(lines[0], 'id,gold,result,reason,question,errorCode');
  assert.match(lines.find(line => line.startsWith('q16,')), /^q16,out-of-scope,fail,request_failed,.*TIMEOUT$/);
  assert.match(lines.find(line => line.startsWith('q17,')), /^q17,out-of-scope,pass,,/);
});

test('both QA CLIs return usage errors for unknown commands', () => {
  for (const name of [trials, rag]) {
    const output = run(name, 'unknown');
    assert.equal(output.status, 2);
    assert.match(output.stderr, /Usage:/);
    assert.equal(output.stdout, '');
  }
});
