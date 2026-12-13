import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeFiles } from './deploy.mjs';
import { parseEnv } from './preflight.mjs';

/**
 * Week 8 (Phát): AI quota/usage status on the VPS without the admin web UI (prod runs without
 * LENS_ADMIN_UI). Read-only: one `docker compose exec -T backend node -` that reads the `lens-ai:*`
 * Redis keys with the backend's own REDIS_URL and prints counts. Owner ids in per-user budget keys
 * are dropped inside the container, so the output has no user identifiers, prompts or secrets.
 *
 *   node scripts/deploy/quota-status.mjs --compose-env /srv/githot-lens/secrets/compose.env [--days 7] [--out status.json] [--check] [--json]
 *     [--repo <cây code có compose.yaml>; mặc định là repo chứa script này]
 *   node scripts/deploy/quota-status.mjs --raw raw.json [--now <ISO>]      # offline, for tests/replays
 *
 * The output has `ai.usage` in the same shape as GET /v1/admin/status, so it feeds
 * scripts/dev/ai-cost-report.mjs directly. `--check` exits 1 when there is a warning (cron/monitoring).
 */

const DAY_MS = 86_400_000;
export const WARN_PERCENT = 80;

/** Runs inside the backend container (CommonJS from stdin, cwd /app so `ioredis` resolves). */
export const COLLECTOR = String.raw`
const Redis = require('ioredis');
const MODEL = /^[A-Z_]*MODEL$/;
(async () => {
  const redis = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, connectTimeout: 3000 });
  redis.on('error', () => {});
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (name === 'AI_PROVIDER' || name === 'AI_PROVIDER_CALLS_PER_DAY' || name === 'AI_USER_CALLS_PER_DAY' || MODEL.test(name)) env[name] = value;
  }
  const keys = [];
  let cursor = '0';
  do {
    const [next, batch] = await redis.scan(cursor, 'MATCH', 'lens-ai:*', 'COUNT', 500);
    cursor = next;
    keys.push(...batch);
  } while (cursor !== '0' && keys.length < 5000);
  const usage = {}, budget = [], gates = [];
  for (const key of keys) {
    if (key.startsWith('lens-ai:usage:')) usage[key.slice(14)] = await redis.hgetall(key);
    else if (key.startsWith('lens-ai:budget:')) {
      const scope = key.slice(15).split(':');
      const [used, ttl] = await Promise.all([redis.get(key), redis.pttl(key)]);
      // user:<ownerId>:<provider> -> owner dropped here; never leaves the container.
      budget.push(scope[0] === 'user'
        ? { scope: 'user', provider: scope.at(-1), used: Number(used) || 0, ttlMs: ttl }
        : { scope: scope[0], provider: scope[1], model: scope.slice(2).join(':'), used: Number(used) || 0, ttlMs: ttl });
    } else if (key.startsWith('lens-ai:gate:')) {
      let state = null;
      try { state = JSON.parse(await redis.get(key)); } catch {}
      gates.push({ key: key.slice(13), until: state && state.until, reason: state && state.reason });
    }
  }
  redis.disconnect();
  process.stdout.write(JSON.stringify({ env, usage, budget, gates, keys: keys.length }));
})().catch(error => { console.error('collector failed: ' + (error.code || error.name)); process.exit(1); });
`;

const usageDate = now => new Date(now).toISOString().slice(0, 10);
const int = value => (Number.isFinite(Number(value)) ? Number(value) : 0);
const limit = value => (Number(value) > 0 ? Number(value) : 0);

/** `lens-ai:usage:<date>:<provider>:<model>` hashes → rows shaped like AiUsageMeter.summary(). */
export function usageRows(usage, now, days = 7) {
  const wanted = new Set(Array.from({ length: Math.max(1, Math.min(days, 35)) }, (_, i) => usageDate(now - i * DAY_MS)));
  const rows = [];
  for (const [suffix, row] of Object.entries(usage ?? {})) {
    const [date, provider, ...model] = suffix.split(':');
    if (!wanted.has(date) || !provider || !model.length) continue;
    const errors = Object.fromEntries(Object.entries(row).filter(([field]) => field.startsWith('error:')).map(([field, value]) => [field.slice(6), int(value)]));
    rows.push({
      date, provider, model: model.join(':'),
      calls: int(row.calls), completed: int(row.completed), usageMissing: int(row.usageMissing),
      inputTokens: int(row.inputTokens), outputTokens: int(row.outputTokens), latencyMsSum: int(row.latencyMsSum),
      embedBatches: int(row.embedBatches), embedTexts: int(row.embedTexts), errors,
    });
  }
  return rows.sort((a, b) => b.date.localeCompare(a.date) || a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model));
}

/** Collector output → report with today's budget use and warnings. No owner ids in input or output. */
export function buildReport(raw, { now = Date.now(), days = 7 } = {}) {
  const env = raw?.env ?? {};
  const limits = { providerCallsPerDay: limit(env.AI_PROVIDER_CALLS_PER_DAY), userCallsPerDay: limit(env.AI_USER_CALLS_PER_DAY) };
  const models = Object.fromEntries(Object.entries(env).filter(([name]) => /MODEL$/.test(name)));
  const usage = usageRows(raw?.usage, now, days);
  const budget = raw?.budget ?? [];
  const percent = (used, max) => (max ? Math.round((used / max) * 1000) / 10 : null);

  const providers = budget.filter(row => row.scope === 'provider').map(row => ({
    provider: row.provider, model: row.model, used: row.used, limit: limits.providerCallsPerDay || null,
    percent: percent(row.used, limits.providerCallsPerDay), resetInMinutes: row.ttlMs > 0 ? Math.ceil(row.ttlMs / 60_000) : null,
  })).sort((a, b) => b.used - a.used);
  const userRows = budget.filter(row => row.scope === 'user');
  const users = {
    limit: limits.userCallsPerDay || null,
    activeToday: userRows.length,
    maxUsed: userRows.reduce((max, row) => Math.max(max, row.used), 0),
    atLimit: limits.userCallsPerDay ? userRows.filter(row => row.used >= limits.userCallsPerDay).length : 0,
  };
  const gates = (raw?.gates ?? []).map(gate => ({
    key: gate.key, reason: gate.reason ?? null,
    blockedUntil: Number.isFinite(gate.until) ? new Date(gate.until).toISOString() : null,
  }));

  const alerts = [];
  if (!env.AI_PROVIDER) alerts.push({ level: 'warn', code: 'AI_PROVIDER_UNSET', message: 'AI_PROVIDER chưa đặt: chat/RAG/trích lịch tắt' });
  if (!limits.providerCallsPerDay || !limits.userCallsPerDay) alerts.push({ level: 'warn', code: 'BUDGET_UNSET', message: 'AI_PROVIDER_CALLS_PER_DAY và AI_USER_CALLS_PER_DAY phải > 0 trên production' });
  for (const row of providers) {
    if (row.percent !== null && row.percent >= WARN_PERCENT) alerts.push({ level: 'warn', code: 'PROVIDER_BUDGET_HIGH', message: `${row.provider}/${row.model} đã dùng ${row.used}/${row.limit} lượt hôm nay (${row.percent}%)` });
  }
  for (const gate of gates) alerts.push({ level: 'warn', code: 'PROVIDER_PAUSED', message: `Cổng ${gate.key} đang chặn${gate.reason ? ` (${gate.reason})` : ''}${gate.blockedUntil ? ` tới ${gate.blockedUntil}` : ''}` });
  if (users.atLimit) alerts.push({ level: 'info', code: 'USERS_AT_LIMIT', message: `${users.atLimit} người dùng đã hết ${users.limit} lượt hôm nay` });
  const today = usageDate(now);
  for (const row of usage.filter(r => r.date === today)) {
    const quota = (row.errors.QUOTA_EXHAUSTED ?? 0) + (row.errors.RATE_LIMITED ?? 0);
    if (quota) alerts.push({ level: 'warn', code: 'PROVIDER_QUOTA_ERRORS', message: `${row.provider}/${row.model}: ${quota} lỗi quota/rate limit của provider hôm nay` });
    if (row.usageMissing) alerts.push({ level: 'info', code: 'USAGE_MISSING', message: `${row.provider}/${row.model}: ${row.usageMissing} lượt không có số token (chi phí là cận dưới)` });
  }

  return {
    generatedAt: new Date(now).toISOString(),
    ai: { provider: env.AI_PROVIDER || null, models, limits, usage, budgetToday: { providers, users }, gates },
    alerts,
  };
}

export function formatReport(report) {
  const lines = [`Quota AI lúc ${report.generatedAt} (UTC) — provider: ${report.ai.provider ?? '(chưa đặt)'}`];
  const { limits, budgetToday, usage } = report.ai;
  lines.push(`Hạn mức/ngày: toàn hệ thống ${limits.providerCallsPerDay || 'không giới hạn'} lượt mỗi model, mỗi người ${limits.userCallsPerDay || 'không giới hạn'} lượt`);
  if (!budgetToday.providers.length) lines.push('Hôm nay: chưa có lượt gọi nào bị tính vào budget');
  for (const row of budgetToday.providers) lines.push(`  ${row.provider}/${row.model}: ${row.used}/${row.limit ?? '∞'}${row.percent !== null ? ` (${row.percent}%)` : ''}${row.resetInMinutes ? `, đặt lại sau ${row.resetInMinutes} phút` : ''}`);
  lines.push(`  Người dùng có gọi AI: ${budgetToday.users.activeToday}, nhiều nhất ${budgetToday.users.maxUsed} lượt, đã hết lượt: ${budgetToday.users.atLimit}`);
  lines.push(`Sử dụng ${new Set(usage.map(r => r.date)).size} ngày gần nhất có dữ liệu:`);
  if (!usage.length) lines.push('  (không có lượt gọi AI nào trong khoảng này)');
  for (const row of usage) {
    const errors = Object.entries(row.errors).map(([code, count]) => `${code}:${count}`).join(' ');
    const avg = row.completed ? Math.round(row.latencyMsSum / row.completed) : 0;
    lines.push(`  ${row.date} ${row.provider}/${row.model}: ${row.calls} lượt, ${row.completed} xong, token vào/ra ${row.inputTokens}/${row.outputTokens}${row.usageMissing ? ` (thiếu ${row.usageMissing})` : ''}, embed ${row.embedTexts} đoạn, TB ${avg} ms${errors ? `, lỗi ${errors}` : ''}`);
  }
  lines.push(report.alerts.length ? 'Cảnh báo:' : 'Cảnh báo: không có');
  for (const alert of report.alerts) lines.push(`  [${alert.level}] ${alert.code}: ${alert.message}`);
  return lines.join('\n');
}

function collect(composeEnvPath, root) {
  const composeEnv = parseEnv(readFileSync(composeEnvPath, 'utf8'));
  const args = ['compose', ...composeFiles(composeEnv), '--env-file', composeEnvPath, 'exec', '-T', 'backend', 'node', '-'];
  const result = spawnSync('docker', args, { cwd: root, input: COLLECTOR, encoding: 'utf8', timeout: 60_000 });
  if (result.status !== 0) throw new Error(`Không đọc được Redis qua backend: ${(result.stderr || '').trim().split('\n').at(-1) || `exit ${result.status}`}`);
  return JSON.parse(result.stdout);
}

function option(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  try {
    const root = resolve(option(args, '--repo') ?? resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
    const rawPath = option(args, '--raw');
    const composeEnv = option(args, '--compose-env');
    if (!rawPath && !composeEnv) throw new Error('Usage: node scripts/deploy/quota-status.mjs --compose-env <compose.env> [--days 7] [--out status.json] [--check] | --raw <raw.json>');
    const raw = rawPath ? JSON.parse(readFileSync(rawPath, 'utf8')) : collect(resolve(composeEnv), root);
    const nowText = option(args, '--now');
    const report = buildReport(raw, { now: nowText ? Date.parse(nowText) : Date.now(), days: Number(option(args, '--days') ?? 7) });
    const out = option(args, '--out');
    if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
    console.log(args.includes('--json') ? JSON.stringify(report, null, 2) : formatReport(report));
    if (args.includes('--check') && report.alerts.some(alert => alert.level === 'warn')) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
