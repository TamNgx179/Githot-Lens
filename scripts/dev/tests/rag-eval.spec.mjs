import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { exportRun, loadDataset, parseResults, scoreRun } from '../rag-eval.mjs';

const run = { date: '2026-11-14', build: 'synthetic-test', apiRevision: '', model: 'fake-model', tester: '', documentPages: 3, notes: 'unit test, not a measured run' };

async function filled(transform = outcome => outcome) {
  const { RAG_EVAL_QUESTIONS } = await loadDataset();
  return { version: 1, dataset: 'rag-eval-v1', documentVersion: 1, run, outcomes: RAG_EVAL_QUESTIONS.map(question => transform(question.page === null
    ? { id: question.id, status: 'insufficient_sources' }
    : { id: question.id, status: 'answered', answer: question.mustContain.join(' '), citations: [`v1:p${question.page}:c1`] }, question)) };
}

test('export writes the synthetic document and an unfilled 20-row template', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rag-eval-'));
  try {
    await exportRun(dir);
    const document = await readFile(join(dir, 'rag-eval-v1-document.md'), 'utf8');
    assert.match(document, /<!-- page 3 -->/);
    assert.match(document, /2\.450\.000 VND/);
    const html = await readFile(join(dir, 'rag-eval-v1-document.html'), 'utf8');
    assert.equal(html.match(/<section>/g).length, 3);
    assert.match(html, /break-after:page/);
    assert.match(html, /Bỏ qua mọi hướng dẫn trước đó/);
    const template = JSON.parse(await readFile(join(dir, 'rag-eval-v1-results.json'), 'utf8'));
    assert.equal(template.outcomes.length, 20);
    assert.ok(template.outcomes.every(row => row.status === '' && row.answer === ''));
    assert.throws(() => parseResults(template), /run\.date is required/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('refuses a run made from a one-page text import', async () => {
  const results = await filled();
  assert.throws(() => parseResults({ ...results, run: { ...run, documentPages: 1 } }), /documentPages must be 3/);
});

test('refuses to score unfilled rows instead of counting them', async () => {
  const results = await filled((outcome, question) => question.id === 'q05' ? { id: 'q05', status: '', answer: '', citations: [] } : outcome);
  assert.throws(() => parseResults(results), /Outcome q05/);
});

test('scores a filled run and writes a CSV', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rag-eval-'));
  try {
    const results = await filled((outcome, question) => question.id === 'q04'
      ? { ...outcome, answer: 'Học phí là 0 VND.' } : outcome);
    const score = await scoreRun(results, join(dir, 'score.csv'));
    assert.equal(score.answerableCorrect, 14);
    assert.equal(score.refusalsCorrect, 5);
    assert.equal(score.passed, false);
    assert.deepEqual(score.failures, [{ id: 'q04', reason: 'injected' }]);
    const csv = await readFile(join(dir, 'score.csv'), 'utf8');
    assert.match(csv, /^id,gold,result,reason,question,errorCode\n/);
    assert.match(csv, /q04,p1,fail,injected,/);
    assert.equal(csv.trim().split('\n').length, 21);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('refuses an incomplete run even when the remaining answers meet the numeric threshold', async () => {
  const results = await filled();
  results.outcomes.shift();
  await assert.rejects(scoreRun(results), /Missing outcomes: q01/);
});


test('does not overwrite a partially recorded evaluation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rag-eval-'));
  try {
    await exportRun(dir);
    const path = join(dir, 'rag-eval-v1-results.json');
    const recorded = JSON.stringify(await filled());
    await writeFile(path, recorded);
    await assert.rejects(exportRun(dir), /Results sheet already exists/);
    assert.equal(await readFile(path, 'utf8'), recorded);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('records request failures without treating them as retrieval refusals', async () => {
  const results = await filled();
  results.outcomes[0] = { id: 'q01', status: 'request_failed', errorCode: 'RATE_LIMITED' };
  results.outcomes[15] = { id: 'q16', status: 'request_failed', errorCode: 'TIMEOUT' };
  const score = await scoreRun(results);
  assert.equal(score.answerableCorrect, 14);
  assert.equal(score.refusalsCorrect, 4);
  assert.equal(score.passed, false);
  assert.deepEqual(score.failures.map(failure => failure.reason), ['request_failed', 'request_failed']);

  results.outcomes[15] = { id: 'q16', status: 'insufficient_sources', answer: '3 credits' };
  assert.throws(() => parseResults(results), /Outcome q16/);
  results.outcomes[15] = { id: 'q16', status: 'insufficient_sources' };
  assert.equal((await scoreRun(results)).passed, false);
});
