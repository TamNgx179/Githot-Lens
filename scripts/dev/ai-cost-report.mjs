import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Week 7: AI cost from the admin status usage counters (GET /v1/admin/status → ai.usage).
 * Prices are an input the operator copies from the provider's price page on the measurement day;
 * nothing is hard-coded, and a model with usage but no price is an error rather than "free".
 *
 *   node scripts/dev/ai-cost-report.mjs <status.json> <prices.json> [out.csv]
 *
 * prices.json: { "source": "<URL + date read>", "currency": "USD",
 *   "models": { "gemini/gemini-2.5-flash": { "inputPerMTok": 0.3, "outputPerMTok": 2.5, "embedPerMTok": 0 },
 *               "codex/gpt-5": { "plan": "ChatGPT Plus (đã trả theo tháng)" } } }
 * A `plan` entry means usage is covered by a flat subscription: tokens are reported, cost is 0 marginal.
 */
export function parsePrices(prices) {
  if (typeof prices?.source !== 'string' || !prices.source.trim()) throw new Error('prices.source is required (where and when the prices were read)');
  if (typeof prices.models !== 'object' || prices.models === null) throw new Error('prices.models is required');
  for (const [key, price] of Object.entries(prices.models)) {
    if (typeof price?.plan === 'string' && price.plan.trim()) continue;
    for (const field of ['inputPerMTok', 'outputPerMTok']) {
      if (!Number.isFinite(price?.[field]) || price[field] < 0) throw new Error(`${key}.${field} must be a number ≥ 0 (or give "plan")`);
    }
  }
  return prices;
}

export function costReport(status, prices) {
  const usage = status?.ai?.usage;
  if (!Array.isArray(usage)) throw new Error('status.ai.usage missing: save GET /v1/admin/status from a build with usage counters');
  parsePrices(prices);
  const rows = usage.map(row => {
    const key = `${row.provider}/${row.model}`;
    const price = prices.models[key];
    if (!price && (row.calls || row.embedBatches)) throw new Error(`No price for ${key}`);
    const plan = typeof price?.plan === 'string' ? price.plan : null;
    const cost = plan || !price ? 0 : (row.inputTokens * price.inputPerMTok + row.outputTokens * price.outputPerMTok) / 1e6;
    return {
      date: row.date, model: key, calls: row.calls, completed: row.completed, inputTokens: row.inputTokens, outputTokens: row.outputTokens,
      usageMissing: row.usageMissing, embedTexts: row.embedTexts,
      errors: Object.entries(row.errors ?? {}).map(([code, count]) => `${code}:${count}`).join(' '),
      cost: Number(cost.toFixed(6)), pricing: plan ? `plan: ${plan}` : 'per token',
      // Embedding tokens are not reported by the API; cost for embeddings is not included.
      complete: row.usageMissing === 0 && !(row.embedTexts && !plan && price?.embedPerMTok > 0),
    };
  });
  const total = rows.reduce((sum, row) => sum + row.cost, 0);
  return { currency: prices.currency || 'USD', source: prices.source, rows, total: Number(total.toFixed(6)),
    // false = some calls had no token counts, so the total is a lower bound.
    totalIsComplete: rows.every(row => row.complete) };
}

const cell = value => /[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value);
export function toCsv(report) {
  const columns = ['date', 'model', 'calls', 'completed', 'inputTokens', 'outputTokens', 'usageMissing', 'embedTexts', 'errors', 'cost', 'pricing', 'complete'];
  return `${[columns.join(','), ...report.rows.map(row => columns.map(column => cell(row[column])).join(','))].join('\n')}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [statusPath, pricesPath, out] = process.argv.slice(2);
  try {
    if (!statusPath || !pricesPath) throw new Error('Usage: node scripts/dev/ai-cost-report.mjs <status.json> <prices.json> [out.csv]');
    const report = costReport(JSON.parse(await readFile(statusPath, 'utf8')), JSON.parse(await readFile(pricesPath, 'utf8')));
    if (out) await writeFile(out, toCsv(report), { flag: 'wx' });
    console.log(JSON.stringify({ currency: report.currency, total: report.total, totalIsComplete: report.totalIsComplete, rows: report.rows.length }, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
