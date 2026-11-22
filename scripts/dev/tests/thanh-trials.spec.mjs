import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTrialPlan, summarizeTrials } from '../thanh-trials.mjs';

const recorded = (row, status = 'passed') => ({
  ...row, status, build: 'test-build', environment: 'test-environment',
  observed: 'test observation', evidence: `fixture#${row.id}`,
});

test('plans 33 distinct sessions and counts only executed trials', () => {
  const plan = createTrialPlan();
  assert.equal(plan.length, 33);
  assert.equal(new Set(plan.map(row => row.id)).size, 33);
  assert.deepEqual(summarizeTrials([
    recorded(plan[0]), recorded(plan[1], 'failed'), recorded(plan[2], 'blocked'),
  ]), { planned: 33, executed: 2, passed: 1, failed: 1, blocked: 1, pending: 30, acceptanceComplete: false });
  assert.equal(summarizeTrials(plan.map(row => recorded(row))).acceptanceComplete, true);
});

test('rejects duplicate sessions or evidence and incomplete observations', () => {
  const [first, second] = createTrialPlan().map(row => recorded(row));
  assert.throws(() => summarizeTrials([first, first]), /duplicate trial/);
  assert.throws(() => summarizeTrials([first, { ...second, evidence: first.evidence }]), /Duplicate evidence/);
  assert.throws(() => summarizeTrials([{ ...first, observed: ' ' }]), /recorded evidence/);
  assert.throws(() => summarizeTrials([{ ...first, scenario: second.scenario }]), /mismatched/);
});
