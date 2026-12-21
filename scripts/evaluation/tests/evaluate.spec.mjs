import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { evaluate, parseCsv, validateManifest, main } from '../evaluate.mjs';
const manifest = () => ({ schemaVersion: 1, dataClass: 'synthetic', cases: [
  { id: 'ocr-01', scenario: 'Vietnamese OCR', input: 'Synthetic page', expected: 'Correct accents', sourcePage: 1 },
  { id: 'calendar-01', scenario: 'Confirm before save', input: 'Synthetic meeting', expected: 'No event until confirmed', sourcePage: null },
] });
const result = (values = {}) => ({ caseId: 'ocr-01', runId: 'run-01', status: 'passed', durationMs: 100, ...values });
test('reports missing cases and empty metrics without inventing a pass or zero', () => {
  const report = evaluate(manifest(), []);
  assert.equal(report.complete, false); assert.equal(report.allObservedPassed, false);
  assert.equal(report.metrics.durationMs.mean, null); assert.equal(report.cases[0].missing, true);
});
test('aggregates actual observations with nearest-rank percentiles and preserves failed/blocked counts', () => {
  const rows = [100, 200, 300, 400].map((durationMs, index) => result({ runId: `r${index}`, durationMs }));
  rows.push(result({ caseId: 'calendar-01', runId: 'r1', status: 'failed', durationMs: 0 }));
  rows.push(result({ runId: 'blocked', status: 'blocked', durationMs: undefined })); delete rows.at(-1).durationMs;
  const report = evaluate(manifest(), rows);
  assert.equal(report.complete, true); assert.equal(report.allObservedPassed, false);
  assert.equal(report.failed, 1); assert.equal(report.blocked, 1);
  assert.deepEqual(report.metrics.durationMs, { samples: 5, min: 0, max: 400, mean: 200, p50: 200, p95: 400 });
  assert.equal(report.metrics.peakMemoryMb.samples, 0);
});
test('output is deterministic and excludes raw input, expected text, notes and run identifiers', () => {
  const m = manifest(), rows = [result({runId:'a'}), result({runId:'b',durationMs:200})];
  assert.deepEqual(evaluate(m, rows), evaluate(m, [...rows].reverse()));
  const text = JSON.stringify(evaluate(m, rows));
  for (const value of ['Synthetic page', 'Correct accents', 'runId']) assert.equal(text.includes(value), false);
});
for (const [name, change] of [
  ['duplicate manifest id', m => m.cases.push({...m.cases[0]})],
  ['missing expected', m => delete m.cases[0].expected],
  ['zero source page', m => m.cases[0].sourcePage = 0],
  ['private data class', m => m.dataClass = 'private'],
  ['extra manifest field', m => m.secret = 'never output'],
]) test(`rejects ${name}`, () => { const m=manifest();change(m);assert.throws(()=>validateManifest(m)); });
for (const [name, rows] of [
  ['unknown case', [result({caseId:'absent'})]], ['duplicate run', [result(), result()]],
  ['NaN', [result({durationMs:NaN})]], ['infinity', [result({durationMs:Infinity})]],
  ['negative', [result({peakMemoryMb:-1})]], ['wrong unit', [result({durationSeconds:1})]],
  ['fractional bytes', [result({bytesTransferred:1.5})]], ['battery over 100', [result({batteryPercent:101})]],
  ['invalid status', [result({status:'success'})]], ['raw note', [result({note:'private'})]],
]) test(`rejects observations with ${name}`, () => assert.throws(()=>evaluate(manifest(),rows)));
test('accepts BOM, CRLF, quoted numeric CSV and missing optional metrics', () => {
  const rows = parseCsv('\uFEFFcaseId,runId,status,durationMs\r\n"ocr-01",r1,passed,"125"\r\ncalendar-01,r2,blocked,\r\n');
  const report=evaluate(manifest(),rows);assert.equal(report.observedCases,2);assert.equal(report.metrics.durationMs.samples,1);
});
for (const source of ['caseId,runId,status\na,b', 'caseId,runId,status\n"a,b,c',
  'caseId,caseId,status\na,b,c', 'caseId,runId,status,durationSeconds\na,b,passed,1',
  'caseId,runId,status\n"a"oops,b,passed', 'caseId,runId,status,durationMs\nocr-01,r1,passed,NaN']) {
  test(`rejects malformed CSV ${JSON.stringify(source).slice(0,35)}`,()=>assert.throws(()=>evaluate(manifest(),parseCsv(source))));
}
test('rejects incomplete command line',()=>assert.throws(()=>main([]),/Usage/));
test('runs the repository template with portable positional arguments and explicit flags',()=>{
  const cases=fileURLToPath(new URL('../../../docs/evaluation/cases.json',import.meta.url));
  const observations=fileURLToPath(new URL('../../../docs/evaluation/observations-template.csv',import.meta.url));
  const report=main([cases,observations]);
  assert.equal(report.observations,0);assert.equal(report.complete,false);assert.equal(report.plannedCases,10);
  assert.deepEqual(main(['--manifest',cases,'--results',observations]),report);
});

test('replaces even valid identifying case IDs with ordinal aliases while keeping the correct counts', () => {
  const m = manifest();
  m.cases[0].id = 'Synthetic-Person-Sentinel';
  m.cases[1].id = '0900000000';
  const report = evaluate(m, [result({ caseId: m.cases[0].id, runId: 'Private-Run-Sentinel' })]);
  assert.equal(report.schemaVersion, 2);
  assert.deepEqual(report.cases, [
    { caseId: 'case-00001', observations: 1, passed: 1, failed: 0, blocked: 0, missing: false },
    { caseId: 'case-00002', observations: 0, passed: 0, failed: 0, blocked: 0, missing: true },
  ]);
  const output = JSON.stringify(report);
  for (const value of [m.cases[0].id, m.cases[1].id, 'Private-Run-Sentinel']) assert.equal(output.includes(value), false);
});

test('CLI stdout and stderr exclude identifying text and paths for JSON/CSV success and rejection', t => {
  // Deliberately synthetic sentinels, never real credentials or user documents.
  const dir = mkdtempSync(join(tmpdir(), 'lens-Private-Path-Sentinel-'));
  const manifestPath = join(dir, 'cases.json'), resultsPath = join(dir, 'results.json');
  const csvPath = join(dir, 'results.csv');
  t.after(() => {
    for (const path of [manifestPath, resultsPath, csvPath]) {
      try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    rmdirSync(dir);
  });
  const m = manifest(); m.cases[0].id = 'Private-Case-Sentinel';
  m.cases[0].input = 'private@example.invalid'; m.cases[0].expected = 'Private-Expected-Sentinel';
  writeFileSync(manifestPath, JSON.stringify(m));
  const cli = fileURLToPath(new URL('../evaluate.mjs', import.meta.url));
  const run = (path, expectedStatus) => {
    const child = spawnSync(process.execPath, [cli, manifestPath, path], { encoding: 'utf8', windowsHide: true });
    assert.equal(child.error, undefined); assert.equal(child.status, expectedStatus);
    const output = child.stdout + child.stderr;
    for (const value of ['Private-Path-Sentinel', 'Private-Case-Sentinel', 'Private-Run-Sentinel',
      'Private-Expected-Sentinel', 'private@example.invalid', 'Private-Note-Sentinel']) assert.equal(output.includes(value), false);
    if (expectedStatus === 0) assert.equal(JSON.parse(child.stdout).cases[0].observations, 1);
    else { assert.equal(child.stdout, ''); assert.match(child.stderr, /^Evaluation rejected:/); }
  };
  writeFileSync(resultsPath, JSON.stringify([result({ caseId: m.cases[0].id, runId: 'Private-Run-Sentinel' })]));
  run(resultsPath, 0);
  writeFileSync(csvPath, `caseId,runId,status\n${m.cases[0].id},Private-Run-Sentinel,passed\n`);
  run(csvPath, 0);
  writeFileSync(resultsPath, JSON.stringify([result({ note: 'Private-Note-Sentinel' })]));
  run(resultsPath, 1);
  writeFileSync(resultsPath, '{"Private-Note-Sentinel":'); run(resultsPath, 1);
  writeFileSync(csvPath, 'caseId,runId,status\n"Private-Note-Sentinel'); run(csvPath, 1);
  run(join(dir, 'Private-Note-Sentinel-missing.json'), 1);
});
