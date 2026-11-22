import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const profiles = ['fixed', 'adaptive-low', 'adaptive-medium', 'adaptive-high'];
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const fail = () => { throw new Error('Invalid or incomparable document benchmark report'); };
const percentile = (values, q) => values.length ? [...values].sort((a,b) => a-b)[Math.ceil(values.length * q) - 1] : null;
/** No sensor inference and no cross-device/profile aggregation. PSS is sampled, never true peak. */
export function summarize(report) {
  if (report?.version !== 1 || typeof report.emulator !== 'boolean' || !Number.isSafeInteger(report.sdkInt) ||
    report.sdkInt < 35 || typeof report.deviceModel !== 'string' || !report.deviceModel ||
    typeof report.buildVersion !== 'string' || !report.buildVersion ||
    !(report.totalRamBytes === null || positive(report.totalRamBytes)) ||
    report.batterySavings !== null || report.thermalSavings !== null ||
    report.physicalTierAcceptance !== 'not-run' || !Array.isArray(report.rows) || !Array.isArray(report.cases)) fail();
  const names = new Set();
  for (const item of report.cases) {
    if (!item || typeof item.name !== 'string' || names.has(item.name) || !/^[a-f0-9]{64}$/.test(item.fixtureSha256) ||
      !['passed','failed'].includes(item.status) || typeof item.expected !== 'string' || typeof item.actual !== 'string' ||
      typeof item.released !== 'boolean' || item.status === 'passed' && (item.expected !== item.actual || !item.released)) fail();
    names.add(item.name);
  }
  const seen = new Set(), hashes = new Set(), grouped = new Map(profiles.map(p => [p, []]));
  for (const row of report.rows) {
    if (!row || !profiles.includes(row.profile) || !Number.isSafeInteger(row.round) || row.round < 1 ||
      typeof row.warmup !== 'boolean' || row.warmup !== (row.round === 1) ||
      !['passed','failed'].includes(row.status) || !/^[a-f0-9]{64}$/.test(row.fixtureSha256)) fail();
    const key = `${row.profile}:${row.round}`;
    if (seen.has(key)) fail(); seen.add(key); hashes.add(row.fixtureSha256);
    if (row.status === 'passed' && (!positive(row.elapsedMs) || !positive(row.bitmapBytes) ||
      !positive(row.sampledMaxPssKb) || !Number.isSafeInteger(row.pssSampleCount) || row.pssSampleCount < 1 ||
      row.pssSamplingIntervalMs !== 20 || !Number.isSafeInteger(row.width) || row.width < 1 ||
      !Number.isSafeInteger(row.height) || row.height < 1 || row.width * row.height > 2_000_000 ||
      row.bitmapBytes < row.width * row.height * 4 || row.digitsCorrect !== true)) fail();
    if (!row.warmup) grouped.get(row.profile).push(row);
  }
  if (hashes.size > 1) fail();
  const fixedByRound = new Map(grouped.get('fixed')
    .filter(row => row.status === 'passed').map(row => [row.round, row]));
  const summaries = profiles.map(policyProfile => {
    const rows = grouped.get(policyProfile), passed = rows.filter(row => row.status === 'passed');
    const paired = passed.filter(row => fixedByRound.has(row.round));
    return { policyProfile, n: rows.length, passed: passed.length, failed: rows.length-passed.length,
      latencyMedianMs: percentile(passed.map(row=>row.elapsedMs), .5), latencyP95Ms: percentile(passed.map(row=>row.elapsedMs), .95),
      bitmapMedianBytes: percentile(passed.map(row=>row.bitmapBytes), .5),
      sampledMaxPssMedianKb: percentile(passed.map(row=>row.sampledMaxPssKb), .5),
      pairedRounds: paired.length,
      latencyMedianChangePct: percentile(paired.map(row => 100 * (row.elapsedMs / fixedByRound.get(row.round).elapsedMs - 1)), .5),
      bitmapMedianChangePct: percentile(paired.map(row => 100 * (row.bitmapBytes / fixedByRound.get(row.round).bitmapBytes - 1)), .5) };
  });
  const roundsAreComplete = profiles.every(profile => {
    const rounds = report.rows.filter(row => row.profile === profile).map(row => row.round).sort((a, b) => a - b);
    return rounds.length === fixedByRound.size + 1 && rounds.every((round, index) => round === index + 1);
  });
  const requiredCases = ['text','scan','mixed','blank','corrupt','empty','locked','page-limit','byte-limit','cancel','invalid-page','invalid-policy','unreadable'];
  const complete = requiredCases.every(name=>names.has(name)) && report.cases.every(c=>c.status==='passed') &&
    summaries.every(s=>s.n>=5 && s.failed===0) && roundsAreComplete &&
    profiles.every(p=>report.rows.some(r=>r.profile===p && r.warmup && r.status==='passed'));
  return { version: 1, complete, emulator: report.emulator, deviceModel: report.deviceModel, sdkInt: report.sdkInt,
    buildVersion: report.buildVersion, totalRamBytes: report.totalRamBytes, fixtureSha256: [...hashes][0] ?? null,
    batterySavings: null, thermalSavings: null, physicalTierAcceptance: 'not-run',
    pssMeaning: 'sampled process PSS, not true peak or per-task allocation', summaries };
}
export function csv(summary) {
  const keys = ['policyProfile','n','passed','failed','latencyMedianMs','latencyP95Ms','bitmapMedianBytes','sampledMaxPssMedianKb','pairedRounds','latencyMedianChangePct','bitmapMedianChangePct'];
  const metadata = ['deviceModel','sdkInt','emulator','buildVersion','fixtureSha256'];
  const cell = value => '"'+String(value ?? 'unknown').replaceAll('"','""')+'"';
  return [...metadata,...keys].join(',')+'\n'+summary.summaries.map(row=>[...metadata.map(k=>summary[k]),...keys.map(k=>row[k])].map(cell).join(',')).join('\n')+'\n';
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node scripts/dev/document-benchmark.mjs instrumentation.txt output-prefix');
  const raw = await readFile(input, 'utf8');
  const marker = raw.split(/\r?\n/).find(line=>line.startsWith('INSTRUMENTATION_RESULT: lensReport='));
  const report = marker ? JSON.parse(marker.slice(marker.indexOf('=')+1)) : JSON.parse(raw);
  const result = summarize(report);
  await writeFile(output+'.json', JSON.stringify({ report, summary: result }, null, 2)+'\n');
  await writeFile(output+'.csv', csv(result));
  console.log(JSON.stringify(result));
  if (!result.complete) process.exitCode = 1;
}
