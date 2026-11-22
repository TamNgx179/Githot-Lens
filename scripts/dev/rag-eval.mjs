import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * AC-16 helper. The question set and scorer live in the mobile source (single source of truth);
 * this wrapper only exports files for a manual/real run and scores the filled results. It never
 * calls the API or an AI provider, and it never invents results.
 *
 *   node scripts/dev/rag-eval.mjs export <out-dir>
 *   node scripts/dev/rag-eval.mjs score <results.json> [out.csv]
 */
const DATASET = new URL('../../apps/mobile/src/features/documents/eval/rag-eval-v1.ts', import.meta.url);

export async function loadDataset() {
  // Node 22.18+ strips TypeScript types by default; older versions need --experimental-strip-types.
  try { return await import(DATASET.href); }
  catch (error) { throw new Error(`Cannot load the question set (needs Node 22.18+ type stripping): ${error.message}`); }
}

const csvCell = value => /[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value);

export async function exportRun(outDir) {
  const { RAG_EVAL_DOCUMENT, RAG_EVAL_QUESTIONS } = await loadDataset();
  await mkdir(outDir, { recursive: true });
  const resultsPath = resolve(outDir, 'rag-eval-v1-results.json');
  const template = {
    version: 1, dataset: 'rag-eval-v1', documentVersion: 1,
    run: { date: '', build: '', apiRevision: '', model: '', tester: '', documentPages: null, notes: '' },
    outcomes: RAG_EVAL_QUESTIONS.map(question => ({ id: question.id, question: question.question, status: '', answer: '', citations: [] })),
  };
  try {
    await writeFile(resultsPath, `${JSON.stringify(template, null, 2)}\n`, { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new Error('Results sheet already exists. Choose a new export directory.', { cause: error });
  }
  // Markdown is for reading the fixture; use the printed HTML for page-level evaluation.
  const pages = RAG_EVAL_DOCUMENT.pages.map((text, index) => `<!-- page ${index + 1} -->\n${text}`).join('\n\n');
  await writeFile(resolve(outDir, 'rag-eval-v1-document.md'), `# ${RAG_EVAL_DOCUMENT.name}\n\n${pages}\n`);
  // Lens imports pasted text/Markdown as ONE page, which would make every citation page 1. Print this
  // HTML to PDF in a browser (one section per sheet) and import that 3-page PDF instead.
  const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const sheets = RAG_EVAL_DOCUMENT.pages
    .map(text => `<section>${text.split('\n').map(line => `<p>${escape(line)}</p>`).join('')}</section>`).join('\n');
  await writeFile(resolve(outDir, 'rag-eval-v1-document.html'), `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>${escape(RAG_EVAL_DOCUMENT.name)}</title>
<style>body{font:14pt/1.5 Arial,sans-serif;margin:0}section{padding:24pt;break-after:page;page-break-after:always}section:last-child{break-after:auto;page-break-after:auto}</style>
</head><body>
${sheets}
</body></html>
`);
  return { files: ['rag-eval-v1-document.html', 'rag-eval-v1-document.md', 'rag-eval-v1-results.json'], questions: RAG_EVAL_QUESTIONS.length };
}

/** Rejects unfilled or malformed rows instead of scoring them as failures or passes. */
export function parseResults(results) {
  if (results?.version !== 1 || results.dataset !== 'rag-eval-v1' || !Array.isArray(results.outcomes)) throw new Error('Not a rag-eval-v1 results file');
  for (const field of ['date', 'build', 'model']) {
    if (typeof results.run?.[field] !== 'string' || !results.run[field].trim()) throw new Error(`run.${field} is required`);
  }
  if (results.run.documentPages !== 3) throw new Error('run.documentPages must be 3: import the printed 3-page PDF, not pasted text');
  return results.outcomes.map(row => {
    if (row?.status === 'insufficient_sources' && (row.answer === undefined || typeof row.answer === 'string' && !row.answer.trim()) &&
        (row.citations === undefined || Array.isArray(row.citations) && row.citations.length === 0)) {
      return { id: row.id, status: 'insufficient_sources' };
    }
    if (row?.status === 'request_failed' && typeof row.errorCode === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/.test(row.errorCode)) {
      return { id: row.id, status: 'request_failed', errorCode: row.errorCode };
    }
    if (row?.status === 'answered' && typeof row.answer === 'string' && row.answer.trim() && Array.isArray(row.citations) &&
      row.citations.every(id => typeof id === 'string')) return { id: row.id, status: 'answered', answer: row.answer, citations: row.citations };
    throw new Error(`Outcome ${row?.id ?? '?'}: invalid status or fields (answered, insufficient_sources, request_failed)`);
  });
}

export async function scoreRun(results, csvPath) {
  const { RAG_EVAL_QUESTIONS, scoreRagRun } = await loadDataset();
  const outcomes = parseResults(results);
  const score = scoreRagRun(outcomes, RAG_EVAL_QUESTIONS, results.documentVersion ?? 1);
  if (score.missing.length) throw new Error(`Missing outcomes: ${score.missing.join(', ')}`);
  if (csvPath) {
    const failed = new Map(score.failures.map(failure => [failure.id, failure.reason]));
    const errors = new Map(outcomes.filter(row => row.status === 'request_failed').map(row => [row.id, row.errorCode]));
    const rows = RAG_EVAL_QUESTIONS.map(question => [question.id, question.page === null ? 'out-of-scope' : `p${question.page}`,
      failed.has(question.id) ? 'fail' : 'pass', failed.get(question.id) ?? '', question.question, errors.get(question.id) ?? '']);
    const header = ['id', 'gold', 'result', 'reason', 'question', 'errorCode'];
    await writeFile(csvPath, `${[header, ...rows].map(row => row.map(csvCell).join(',')).join('\n')}\n`);
  }
  return { ...score, run: { ...results.run } };
}

async function main([command, path, csv]) {
  if (command === 'export' && path) {
    const { files } = await exportRun(resolve(path));
    console.log(`Wrote ${files.join(', ')} to ${resolve(path)}`);
    return 0;
  }
  if (command === 'score' && path) {
    const score = await scoreRun(JSON.parse(await readFile(resolve(path), 'utf8')), csv && resolve(csv));
    console.log(`Answerable: ${score.answerableCorrect}/${score.answerableTotal} (need ≥12)`);
    console.log(`Insufficient sources: ${score.refusalsCorrect}/${score.refusalsTotal} (need ${score.refusalsTotal})`);
    for (const failure of score.failures) console.log(`  ${failure.id}: ${failure.reason}`);
    console.log(`AC-16 retrieval part: ${score.passed ? 'PASS' : 'FAIL'} · model ${score.run.model} · build ${score.run.build}`);
    return score.passed ? 0 : 1;
  }
  console.error('Usage: node scripts/dev/rag-eval.mjs export <out-dir> | score <results.json> [out.csv]');
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => { console.error(error.message); process.exitCode = 2; });
}
