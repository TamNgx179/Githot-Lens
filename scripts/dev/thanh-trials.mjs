import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scenarios = [
  'chat-reconnect', 'chat-interrupted', 'small-screen-language',
  'image-ocr', 'pdf-text-and-scan', 'invalid-file', 'pause-resume',
  'resource-pressure', 'rag-answer-source', 'rag-insufficient', 'rag-injection',
];

export function createTrialPlan() {
  return Array.from({ length: 3 }, (_, round) =>
    scenarios.map((scenario, index) => ({
      id: `T${String(round * scenarios.length + index + 1).padStart(2, '0')}`,
      scenario, status: 'pending', build: '', environment: '', observed: '', evidence: '',
    })),
  ).flat();
}

export function summarizeTrials(rows) {
  if (!Array.isArray(rows)) throw new Error('Expected an array of trial records');
  const planned = new Map(createTrialPlan().map(row => [row.id, row.scenario]));
  const seen = new Set();
  const evidence = new Set();
  const counts = { passed: 0, failed: 0, blocked: 0, pending: planned.size };
  for (const row of rows) {
    if (!row || !planned.has(row.id) || planned.get(row.id) !== row.scenario || seen.has(row.id)) {
      throw new Error(`Unknown, mismatched or duplicate trial: ${row?.id}`);
    }
    seen.add(row.id);
    if (row.status === 'pending') continue;
    if (!['passed', 'failed', 'blocked'].includes(row.status) ||
        !['build', 'environment', 'observed', 'evidence'].every(key =>
          typeof row[key] === 'string' && row[key].trim())) {
      throw new Error(`Trial ${row.id} needs a valid status and recorded evidence`);
    }
    const reference = row.evidence.trim();
    if (evidence.has(reference)) throw new Error(`Duplicate evidence reference: ${row.id}`);
    evidence.add(reference);
    counts[row.status] += 1;
    counts.pending -= 1;
  }
  const executed = counts.passed + counts.failed;
  return { planned: planned.size, executed, ...counts, acceptanceComplete: counts.passed === planned.size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, path] = process.argv.slice(2);
  try {
    if (!path || !['export', 'summarize'].includes(command)) {
      throw new Error('Usage: node scripts/dev/thanh-trials.mjs export|summarize <trial-plan.json>');
    }
    if (command === 'export') {
      await writeFile(path, JSON.stringify(createTrialPlan(), null, 2) + '\n', { flag: 'wx' });
    } else {
      const summary = summarizeTrials(JSON.parse(await readFile(path, 'utf8')));
      console.log(JSON.stringify(summary, null, 2));
      if (!summary.acceptanceComplete) process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
