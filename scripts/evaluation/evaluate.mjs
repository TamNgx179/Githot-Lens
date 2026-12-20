/** Offline only: validate supplied observations, never run providers or invent measurements. */
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const METRICS = ['durationMs', 'peakMemoryMb', 'bytesTransferred', 'batteryPercent'];
const COLUMNS = ['caseId', 'runId', 'status', ...METRICS];
const STATUSES = ['passed', 'failed', 'blocked'];
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
class ValidationError extends Error {}
function assert(test, message) { if (!test) throw new ValidationError(message); }
function keys(value, allowed, label) { assert(object(value) && Object.keys(value).every(key => allowed.includes(key)), `${label}: unsupported fields`); }
function text(value, label, max = 2000) { assert(typeof value === 'string' && value.trim().length > 0 && value.length <= max, `${label}: required text`); }

export function validateManifest(manifest) {
  keys(manifest, ['schemaVersion', 'dataClass', 'cases'], 'manifest');
  assert(manifest.schemaVersion === 1, 'manifest: schemaVersion must be 1');
  assert(['synthetic', 'public'].includes(manifest.dataClass), 'manifest: use synthetic or public data');
  assert(Array.isArray(manifest.cases) && manifest.cases.length > 0 && manifest.cases.length <= 10000, 'manifest: 1..10000 cases required');
  const ids = new Set();
  for (const row of manifest.cases) {
    keys(row, ['id', 'scenario', 'input', 'expected', 'sourcePage'], 'case');
    assert(typeof row.id === 'string' && ID.test(row.id) && !ids.has(row.id), 'case: invalid or duplicate id');
    ids.add(row.id);
    for (const field of ['scenario', 'input', 'expected']) text(row[field], `case.${field}`);
    assert(row.sourcePage === null || Number.isSafeInteger(row.sourcePage) && row.sourcePage >= 1, 'case.sourcePage: use a positive page or null');
  }
  return ids;
}

/** RFC4180-style quoted fields, including embedded commas, quotes and newlines. */
export function parseCsv(input) {
  const rows = []; let row = [], field = '', quoted = false, closed = false;
  const source = input.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') { quoted = false; closed = true; }
      else field += char;
    } else if (char === ',' || char === '\n') {
      row.push(field); field = ''; closed = false;
      if (char === '\n') { rows.push(row); row = []; }
    } else if (char === '"') {
      assert(field === '' && !closed, 'CSV: unexpected quote'); quoted = true;
    } else { assert(!closed, 'CSV: content after closing quote'); field += char; }
  }
  assert(!quoted, 'CSV: unclosed quote');
  if (field !== '' || row.length || closed) { row.push(field); rows.push(row); }
  assert(rows.length > 0, 'CSV: missing header');
  const header = rows.shift();
  assert(new Set(header).size === header.length && header.every(name => COLUMNS.includes(name)) &&
    COLUMNS.slice(0, 3).every(name => header.includes(name)), 'CSV: invalid header or units');
  return rows.map(values => {
    assert(values.length === header.length, 'CSV: inconsistent columns');
    return Object.fromEntries(header.flatMap((name, index) => {
      const value = values[index];
      if (METRICS.includes(name) && value === '') return [];
      if (METRICS.includes(name)) {
        assert(/^(?:\d+\.?\d*|\.\d+)$/.test(value), 'CSV: invalid numeric value');
        return [[name, Number(value)]];
      }
      return [[name, value]];
    }));
  });
}

function summarize(values) {
  if (!values.length) return { samples: 0, min: null, max: null, mean: null, p50: null, p95: null };
  const sorted = values.toSorted((a, b) => a - b);
  // Divide before summing to avoid overflow for otherwise valid finite observations.
  const mean = sorted.reduce((sum, value) => sum + value / sorted.length, 0);
  return { samples: values.length, min: sorted[0], max: sorted.at(-1), mean,
    p50: sorted[Math.ceil(sorted.length * .5) - 1], p95: sorted[Math.ceil(sorted.length * .95) - 1] };
}

export function evaluate(manifest, observations) {
  const ids = validateManifest(manifest), seen = new Set();
  assert(Array.isArray(observations) && observations.length <= 100000, 'results: expected an array of at most 100000 observations');
  for (const row of observations) {
    keys(row, COLUMNS, 'result');
    assert(ids.has(row.caseId), 'result: unknown caseId');
    assert(typeof row.runId === 'string' && ID.test(row.runId), 'result: invalid runId');
    const key = `${row.caseId}/${row.runId}`;
    assert(!seen.has(key), 'result: duplicate caseId/runId'); seen.add(key);
    assert(STATUSES.includes(row.status), 'result: invalid status');
    for (const metric of METRICS) if (metric in row) {
      assert(typeof row[metric] === 'number' && Number.isFinite(row[metric]) && row[metric] >= 0, `result.${metric}: finite nonnegative number required`);
      if (metric === 'batteryPercent') assert(row[metric] <= 100, 'result.batteryPercent: maximum 100');
      if (metric === 'bytesTransferred') assert(Number.isSafeInteger(row[metric]), 'result.bytesTransferred: safe integer required');
    }
  }
  const counts = rows => Object.fromEntries(STATUSES.map(status => [status, rows.filter(row => row.status === status).length]));
  const byCase = new Map([...ids].map(id => [id, []]));
  for (const row of observations) byCase.get(row.caseId).push(row);
  // Input identifiers can contain names or phone numbers. Publish only ordinal aliases.
  const cases = [...ids].map((caseId, index) => {
    const rows = byCase.get(caseId);
    return { caseId: `case-${String(index + 1).padStart(5, '0')}`, observations: rows.length, ...counts(rows), missing: rows.length === 0 };
  });
  return { schemaVersion: 2, plannedCases: ids.size, observedCases: cases.filter(row => !row.missing).length,
    observations: observations.length, ...counts(observations), complete: cases.every(row => !row.missing),
    allObservedPassed: observations.length > 0 && observations.every(row => row.status === 'passed'),
    metrics: Object.fromEntries(METRICS.map(metric => [metric, summarize(observations.filter(row => metric in row).map(row => row[metric]))])), cases };
}

function read(path) {
  assert(statSync(path).size <= 5 * 1024 * 1024, 'input: maximum 5 MiB per file');
  return readFileSync(path, 'utf8');
}
export function main(args) {
  const paths = args.length === 2 && args.every(arg => !arg.startsWith('-')) ? args
    : args.length === 4 && args[0] === '--manifest' && args[2] === '--results' ? [args[1], args[3]] : null;
  assert(paths, 'Usage: node scripts/evaluation/evaluate.mjs cases.json observations.json|observations.csv (or --manifest cases.json --results observations.json|observations.csv)');
  const manifest = JSON.parse(read(resolve(paths[0]))), source = read(resolve(paths[1]));
  const observations = paths[1].toLowerCase().endsWith('.csv') ? parseCsv(source) : JSON.parse(source);
  return evaluate(manifest, observations);
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)); }
  catch (error) {
    // Native/parser errors can echo file paths or private input. Only our fixed messages are safe.
    console.error(error instanceof SyntaxError ? 'Evaluation rejected: invalid JSON' :
      error instanceof ValidationError ? `Evaluation rejected: ${error.message}` : 'Evaluation rejected: cannot read or process input file');
    process.exitCode = 1;
  }
}
