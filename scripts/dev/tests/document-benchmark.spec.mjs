import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarize, csv } from '../document-benchmark.mjs';
function fixture() {
  return { version: 1, emulator: true, sdkInt: 36, deviceModel: 'synthetic-emulator', buildVersion: 'test', totalRamBytes: null,
    batterySavings: null, thermalSavings: null, physicalTierAcceptance: 'not-run',
    cases: ['text','scan','mixed','blank','corrupt','empty','locked','page-limit','byte-limit','cancel','invalid-page','invalid-policy','unreadable'].map(name=>({ name, fixtureSha256:'b'.repeat(64), expected:'synthetic', actual:'synthetic', released:true, status:'passed' })),
    rows: ['fixed','adaptive-low','adaptive-medium','adaptive-high'].flatMap(profile=>Array.from({ length:6 }, (_,i)=>({ profile, round:i+1, warmup:i===0,
      elapsedMs:i===0 ? 999 : i*10, bitmapBytes:40000, width:100, height:100, sampledMaxPssKb:20000,
      pssSampleCount:3, pssSamplingIntervalMs:20, digitsCorrect:true, fixtureSha256:'a'.repeat(64), status:'passed' }))) };
}
test('separates warmup, reports per-profile median/p95/counts, preserves emulator/unknown metadata in JSON and CSV', () => {
  const result = summarize(fixture()); assert.equal(result.complete,true); assert.equal(result.emulator,true);
  assert.equal(result.totalRamBytes,null); assert.equal(result.physicalTierAcceptance,'not-run'); assert.equal(result.batterySavings,null);
  for (const row of result.summaries) { assert.equal(row.n,5); assert.equal(row.latencyMedianMs,30); assert.equal(row.latencyP95Ms,50); }
  const text=csv(result); assert.match(text,/deviceModel,sdkInt,emulator/); assert.match(text,/sampledMaxPssMedianKb/); assert.doesNotMatch(text,/peakPss/);
});
test('records failures and incomplete/missing warmup instead of passing only good samples', () => {
  const value=fixture(); value.rows[2]={ ...value.rows[2],status:'failed' };
  const result=summarize(value); assert.equal(result.complete,false); assert.equal(result.summaries[0].failed,1);
  const missing=fixture(); missing.rows.shift(); assert.equal(summarize(missing).complete,false);
  const incomplete=fixture(); incomplete.cases.pop(); assert.equal(summarize(incomplete).complete,false);
});
for (const [name, mutate] of [
  ['duplicate',v=>v.rows.push(v.rows[0])], ['different inputs',v=>v.rows[1].fixtureSha256='c'.repeat(64)],
  ['wrong units',v=>{ v.rows[1].elapsedSeconds=1; delete v.rows[1].elapsedMs; }],
  ['zero samples',v=>v.rows[1].pssSampleCount=0], ['zero memory',v=>v.rows[1].sampledMaxPssKb=0],
  ['nan',v=>v.rows[1].elapsedMs=NaN], ['physical tier instead of policy profile',v=>v.rows[1].profile='phone-low'],
  ['warmup relabeled',v=>v.rows[0].warmup=false], ['oversized bitmap',v=>v.rows[1].width=30000],
  ['failed quality called success',v=>v.rows[1].digitsCorrect=false], ['invented savings',v=>v.batterySavings=25],
  ['duplicate corpus case',v=>v.cases.push(v.cases[0])], ['failed release called success',v=>v.cases[0].released=false],
]) test(`rejects ${name}`,()=>{ const value=fixture(); mutate(value); assert.throws(()=>summarize(value),/Invalid/); });

test('compares adaptive with fixed within each successful measured round', () => {
  const report = fixture();
  for (const row of report.rows.filter(item => item.profile === 'adaptive-low')) {
    row.elapsedMs /= 2;
    row.bitmapBytes *= 2;
  }
  report.rows.find(row => row.profile === 'fixed' && row.round === 2).status = 'failed';
  const summary = summarize(report);
  assert.equal(summary.complete, false);
  assert.deepEqual(summary.summaries[1], {
    policyProfile: 'adaptive-low', n: 5, passed: 5, failed: 0,
    latencyMedianMs: 15, latencyP95Ms: 25, bitmapMedianBytes: 80000, sampledMaxPssMedianKb: 20000,
    pairedRounds: 4, latencyMedianChangePct: -50, bitmapMedianChangePct: 100,
  });
});

test('reports incomplete when the same measured round is absent from every profile', () => {
  const report = fixture();
  report.rows = report.rows.filter(row => row.round !== 3);
  for (const row of report.rows.filter(item => item.round === 6)) {
    report.rows.push({ ...row, round: 7 });
  }
  const result = summarize(report);
  assert.ok(result.summaries.every(row => row.n === 5 && row.passed === 5));
  assert.equal(result.complete, false);
});
