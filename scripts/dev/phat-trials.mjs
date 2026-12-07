import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Week 7 (Phát): 33 trial sessions on AI quota/cost, RAG retrieval, push and admin/ops flows.
 * Exports an empty sheet and summarizes a filled one; it never runs the app or invents results.
 *
 *   node scripts/dev/phat-trials.mjs export <sheet.json>
 *   node scripts/dev/phat-trials.mjs summarize <sheet.json>
 */
export const SCENARIOS = [
  'chat-usage-counted',      // chat answer arrives; admin "Sử dụng AI" row grows by one call
  'budget-exceeded',         // per-user cap reached: app shows the budget message, no provider call counted
  'provider-pause-resume',   // provider paused (quota/429) visible in admin; resume needs MFA step-up and is audited
  'rag-index-ready',         // index a document: ready state, embedding batches counted
  'rag-answer-source',       // answer cites the right page; citation opens it
  'rag-insufficient',        // out-of-document question: insufficient sources, no invented answer
  'push-foreground',         // job done while app open: one in-app notice, no duplicate
  'push-background-tap',     // job done in background: one push; tap opens that result
  'push-after-logout',       // logged out before the job ends: no push on this device
  'admin-health',            // admin status matches reality (worker, DB, flags); flag off blocks the feature
  'retention-cleanup',       // expired job/index is gone from admin counts after the sweep
];

const DEVICE_GROUPS = ['low', 'mid', 'high'];
const RECORDED = ['build', 'device', 'observed', 'evidence'];

/** 3 rounds × 11 scenarios; round N runs on device group N so each scenario covers all three groups. */
export function createTrialPlan() {
  return DEVICE_GROUPS.flatMap((deviceGroup, round) => SCENARIOS.map((scenario, index) => ({
    id: `P${String(round * SCENARIOS.length + index + 1).padStart(2, '0')}`,
    scenario, deviceGroup, status: 'pending', crashed: null, build: '', device: '', observed: '', evidence: '', measurementId: '',
  })));
}

export function summarizeTrials(rows) {
  if (!Array.isArray(rows)) throw new Error('Expected an array of trial records');
  const planned = new Map(createTrialPlan().map(row => [row.id, row]));
  const seen = new Set(), evidence = new Set();
  const counts = { passed: 0, failed: 0, blocked: 0, pending: planned.size };
  const byGroup = Object.fromEntries(DEVICE_GROUPS.map(group => [group, 0]));
  let crashes = 0;
  for (const row of rows) {
    const plan = row && planned.get(row.id);
    if (!plan || plan.scenario !== row.scenario || plan.deviceGroup !== row.deviceGroup || seen.has(row.id)) {
      throw new Error(`Unknown, mismatched or duplicate trial: ${row?.id}`);
    }
    seen.add(row.id);
    if (row.status === 'pending') continue;
    if (!['passed', 'failed', 'blocked'].includes(row.status) || !RECORDED.every(key => typeof row[key] === 'string' && row[key].trim())) {
      throw new Error(`Trial ${row.id} needs a valid status and recorded build/device/observed/evidence`);
    }
    // A blocked session never ran, so it cannot say whether the app crashed.
    if (row.status !== 'blocked' && typeof row.crashed !== 'boolean') throw new Error(`Trial ${row.id} needs crashed: true|false`);
    const reference = row.evidence.trim();
    if (evidence.has(reference)) throw new Error(`Duplicate evidence reference: ${row.id}`);
    evidence.add(reference);
    counts[row.status] += 1;
    counts.pending -= 1;
    if (row.status !== 'blocked') {
      byGroup[row.deviceGroup] += 1;
      if (row.crashed) crashes += 1;
    }
  }
  const executed = counts.passed + counts.failed;
  return {
    planned: planned.size, executed, ...counts, executedByDeviceGroup: byGroup, crashes,
    // Rate over executed sessions only; null until something ran (no 100% out of zero).
    crashFreeRate: executed ? Number(((executed - crashes) / executed).toFixed(4)) : null,
    acceptanceComplete: counts.passed === planned.size && crashes === 0,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, path] = process.argv.slice(2);
  try {
    if (!path || !['export', 'summarize'].includes(command)) throw new Error('Usage: node scripts/dev/phat-trials.mjs export|summarize <sheet.json>');
    if (command === 'export') {
      await writeFile(path, `${JSON.stringify(createTrialPlan(), null, 2)}\n`, { flag: 'wx' });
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
