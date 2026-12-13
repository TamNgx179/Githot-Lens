import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ZONE = 'Asia/Ho_Chi_Minh';
const REFERENCE = '2026-12-01T08:00:00+07:00';
const scenarioNames = ['auth-session', 'device-calendar-confirm', 'google-calendar-confirm', 'calendar-reminder', 'calendar-disconnect-reconnect', 'document-ai-draft', 'worker-recovery', 'worker-cancel-expiry', 'notification-background', 'inbox-read'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const text = v => typeof v === 'string' && v.trim().length > 0;
const fail = message => { throw new Error(message); };

/** Fixed synthetic inputs, independent from generated model answers. */
export function calendarCases() {
  const inputs = [
    ['Họp Sao Mai', '02/12/2026', '09:00', '10:00'],
    ['Khám định kỳ', '03/12/2026', '08:15', '08:45'],
    ['Học thiết kế', '04/12/2026', '14:30', '16:00'],
    ['Ôn tập nhóm', '05/12/2026', '18:00', '19:30'],
    ['Gặp cố vấn', '06/12/2026', '10:00', '10:30'],
    ['Kiểm thử Lens', '07/12/2026', '13:00', '14:00'],
    ['Nộp báo cáo', '08/12/2026', '16:00', '16:15'],
    ['Đọc tài liệu', '09/12/2026', '07:30', '08:30'],
    ['Tập thuyết trình', '10/12/2026', '19:00', '20:00'],
    ['Tổng duyệt', '11/12/2026', '15:00', '17:00'],
    ['Trao đổi dự án', '12/12/2026', '09:00', '10:00'],
    ['Lớp tiếng Anh', '13/12/2026', '18:30', '20:00'],
    ['Đi thư viện', '14/12/2026', '08:00', '09:30'],
    ['Workshop', '15/12/2026', '13:15', '15:45'],
    ['Họp trực tuyến', '16/12/2026', '20:00', '21:00'],
    ['Họp chưa có giờ', '17/12/2026', null, null],
    ['Hẹn chưa có ngày', null, '10:00', '11:00'],
    ['Ngày hội', '18/12/2026', null, null, true],
    ['Sự kiện qua đêm', '19/12/2026', '23:00', '01:00', false, '20/12/2026'],
    ['Sự kiện cuối năm', '31/12/2026', '22:00', '00:30', false, '01/01/2027'],
  ];
  const iso = d => d ? d.split('/').reverse().join('-') : null;
  return inputs.map(([title, date, start, end, allDay = false, endDate = date], i) => {
    const missingFields = [...(!date ? ['date'] : []), ...(!allDay && !start ? ['start'] : []), ...(!allDay && !end ? ['end'] : []), ...(!endDate ? ['endDate'] : [])];
    const lines = [title, date ? `Ngày: ${date}` : 'Chưa xác định ngày.', allDay ? 'Cả ngày.' : start ? `Từ ${start} đến ${end}.` : 'Chưa xác định giờ bắt đầu và kết thúc.', ...(endDate && endDate !== date ? [`Kết thúc ngày ${endDate}.`] : []), `Múi giờ: ${ZONE}.`];
    return { id: `CAL${String(i + 1).padStart(2, '0')}`, sourceType: i < 10 ? 'image' : 'text', text: lines.join('\n'), referenceTime: REFERENCE, timezone: ZONE,
      expected: { title, date: iso(date), endDate: iso(endDate), start, end, allDay, missingFields, status: missingFields.length ? 'needs_input' : 'ready_for_review' } };
  });
}

export function trialPlan() {
  return Array.from({ length: 30 }, (_, i) => ({ id: `TAM${String(i + 1).padStart(2, '0')}`, owner: 'tam', scenario: scenarioNames[i % scenarioNames.length], status: 'pending', build: '', environment: '', startedAt: '', endedAt: '', crashed: null, observed: '', evidence: null }));
}

/** Parts1-3 closure is a separate profile, not a replacement for the20/30 Week7 runs. */
export function polishPlan() {
  return [
    ['form-exit-retention', 'native'], ['keyboard-footer', 'native'], ['large-text-vi-dark', 'native'],
    ['source-prerequisite', 'automated'], ['day-search-origin', 'native'], ['overlap-boundaries', 'automated'],
    ['google-create-edit', 'native'], ['device-create-edit', 'native'], ['device-reminder-background', 'native'],
    ['mixed-batch-no-reinsert', 'automated'], ['google-offline-same-request', 'native'], ['restart-resync', 'native'],
  ].map(([scenario, proofKind], index) => ({ id: `P${String(index + 1).padStart(2, '0')}`, scenario, proofKind }));
}

const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function polishIdentity(build, apkSha256) {
  if (!text(build) || !validHash(apkSha256)) fail('Polish run needs a build and APK SHA256');
}

export async function exportPolish(root, build, apkSha256) {
  polishIdentity(build, apkSha256);
  await mkdir(root); // Exclusive run directory; interrupted runs remain available for review.
  const run = { version: 1, profile: 'calendar-polish', build, apkSha256,
    results: polishPlan().map(row => ({ ...row, status: 'pending', build, apkSha256, environment: '',
      startedAt: '', endedAt: '', observed: '', wrote: false, confirmed: false, evidence: null })) };
  await writeFile(resolve(root, 'polish-results.json'), JSON.stringify(run, null, 2) + '\n', { flag: 'wx' });
}

/** Validates declared proof consistency; never authenticates an observation or controls a provider. */
export async function scorePolish(run, { root, build, apkSha256 }) {
  polishIdentity(build, apkSha256);
  const plan = polishPlan();
  if (run?.version !== 1 || run.profile !== 'calendar-polish' || run.build !== build || run.apkSha256 !== apkSha256 ||
    !Array.isArray(run.results) || run.results.length !== plan.length) fail('Wrong polish profile, build, APK or scenario count');
  const seen = new Set(), evidence = new Set(), proofHashes = new Set();
  const counts = kind => ({ planned: plan.filter(row => row.proofKind === kind).length, passed: 0, failed: 0, blocked: 0, pending: 0 });
  const native = counts('native'), automated = counts('automated');
  for (const row of run.results) {
    const expected = plan.find(value => value.id === row?.id);
    if (!expected || seen.has(row.id) || expected.scenario !== row.scenario || expected.proofKind !== row.proofKind ||
      row.build !== build || row.apkSha256 !== apkSha256) fail('Unknown/duplicate polish scenario, proof kind, build or APK');
    seen.add(row.id);
    if (!['pending', 'passed', 'failed', 'blocked'].includes(row.status)) fail('Invalid polish result status');
    const group = row.proofKind === 'native' ? native : automated;
    if (row.status === 'pending') { group.pending++; continue; }
    metadata(row, build);
    await checkedEvidence(root, row.evidence, evidence);
    if (proofHashes.has(row.evidence.sha256)) fail('Duplicate polish evidence hash');
    proofHashes.add(row.evidence.sha256);
    if (typeof row.wrote !== 'boolean' || typeof row.confirmed !== 'boolean' || row.wrote && !row.confirmed)
      fail('Polish write outcome and explicit confirmation required');
    if (row.status !== 'blocked') {
      const stamp = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
      if (!Number.isFinite(stamp(row.startedAt)) || !Number.isFinite(stamp(row.endedAt)) || stamp(row.endedAt) <= stamp(row.startedAt))
        fail('Actual polish trial timestamps required');
    }
    group[row.status]++;
  }
  const passed = native.passed + automated.passed, failed = native.failed + automated.failed;
  const blocked = native.blocked + automated.blocked, pending = native.pending + automated.pending;
  return { profile: run.profile, build, apkSha256, planned: plan.length, executed: passed + failed, passed, failed, blocked, pending,
    native, automated, acceptanceComplete: passed === plan.length };
}

async function checkedEvidence(root, ref, used) {
  if (!ref || !text(ref.path) || !/^[a-f0-9]{64}$/.test(ref.sha256 ?? '') || isAbsolute(ref.path)) fail('Evidence needs a relative path and SHA256');
  const base = await realpath(root), path = await realpath(resolve(base, ref.path));
  const rel = relative(base, path);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) fail('Evidence must remain inside the run directory');
  if (used.has(path)) fail('Duplicate evidence reference');
  const bytes = await readFile(path);
  if (!bytes.length || hash(bytes) !== ref.sha256) fail('Missing, empty or changed evidence');
  used.add(path);
}

function metadata(row, build) {
  if (!text(build) || row.build !== build || !text(row.environment) || !text(row.observed)) fail('Build/environment/observation required');
}

/** No inference of UI confirmation or live provider success from unit-test counts. */
export async function scoreCalendar(rows, { root, build }) {
  const cases = calendarCases();
  if (!Array.isArray(rows) || rows.length !== cases.length) fail('Exactly20 calendar result rows required');
  const seen = new Set(), evidence = new Set();
  let correct = 0, executed = 0, blocked = 0, pending = 0, writes = 0, confirmedWrites = 0;
  for (const row of rows) {
    const c = cases.find(c => c.id === row?.id);
    if (!c || seen.has(row.id) || row.sourceType !== c.sourceType) fail('Unknown/duplicate case or mismatched source type');
    seen.add(row.id);
    if (row.status === 'pending') { pending++; continue; }
    if (!['executed', 'blocked'].includes(row.status)) fail('Invalid calendar result status');
    metadata(row, build);
    await checkedEvidence(root, row.evidence, evidence);
    if (row.status === 'blocked') { blocked++; continue; }
    if (!text(row.provider) || row.provider === 'fake' || !text(row.model) || typeof row.wrote !== 'boolean') fail('Real provider/model and write outcome required');
    executed++;
    if (row.wrote) { writes++; if (row.confirmed !== true) fail('Unconfirmed calendar write'); confirmedWrites++; }
    const actual = row.actual;
    if (actual && ['title','date','endDate','start','end','allDay','status'].every(k => actual[k] === c.expected[k]) &&
      Array.isArray(actual.missingFields) && JSON.stringify([...actual.missingFields].sort()) === JSON.stringify([...c.expected.missingFields].sort())) correct++;
  }
  return { planned: 20, imageCases: 10, executed, correct, blocked, pending, accuracy: correct / 20, writes, confirmedWrites,
    acceptanceComplete: executed === 20 && correct >= 18 && writes === confirmedWrites };
}

export async function summarizeTrials(rows, { root, build }) {
  const plan = trialPlan();
  if (!Array.isArray(rows) || rows.length !== 30) fail('Exactly30 Tam trials required');
  const seen = new Set(), evidence = new Set();
  let passed = 0, failed = 0, blocked = 0, pending = 0, crashes = 0;
  for (const row of rows) {
    const expected = plan.find(p => p.id === row?.id);
    if (!expected || seen.has(row.id) || row.owner !== 'tam' || row.scenario !== expected.scenario) fail('Unknown/duplicate trial, owner or scenario');
    seen.add(row.id);
    if (row.status === 'pending') { pending++; continue; }
    if (!['passed', 'failed', 'blocked'].includes(row.status)) fail('Invalid trial status');
    metadata(row, build);
    await checkedEvidence(root, row.evidence, evidence);
    if (row.status === 'blocked') { blocked++; continue; }
    const start = Date.parse(row.startedAt), end = Date.parse(row.endedAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || typeof row.crashed !== 'boolean') fail('Actual trial timestamps and crash observation required');
    if (row.status === 'passed' && row.crashed) fail('A crashed trial cannot pass');
    if (row.crashed) crashes++;
    if (row.status === 'passed') passed++; else failed++;
  }
  const executed = passed + failed;
  return { planned: 30, executed, passed, failed, blocked, pending, crashes, crashFreeRate: executed ? (executed - crashes) / executed : null,
    acceptanceComplete: executed === 30 && passed === 30 };
}

const xml = s => s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
export async function exportRun(root, build) {
  if (!text(build)) fail('Build identifier required');
  await mkdir(root); // refuses existing output, preserving partial evidence
  const sharp = (await import('sharp')).default;
  const cases = calendarCases();
  for (const c of cases.filter(c => c.sourceType === 'image')) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="650"><rect width="1200" height="650" fill="white"/>${c.text.split('\n').map((line,i) => `<text x="70" y="${110+i*85}" font-size="40" font-family="Arial" fill="#111">${xml(line)}</text>`).join('')}</svg>`;
    const image = await sharp(Buffer.from(svg)).png().toBuffer();
    c.image = { path: `${c.id}.png`, sha256: hash(image) };
    await writeFile(resolve(root, c.image.path), image, { flag: 'wx' });
  }
  const write = (name, value) => writeFile(resolve(root, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
  await write('cases.json', cases);
  await write('calendar-results.json', cases.map(c => ({ id: c.id, sourceType: c.sourceType, status: 'pending', build, environment: '', observed: '', provider: '', model: '', actual: null, wrote: false, confirmed: false, evidence: null })));
  await write('trials.json', trialPlan());
}

if (process.argv[1] && await realpath(resolve(process.argv[1])) === await realpath(fileURLToPath(import.meta.url))) {
  const [command, path, build, apkSha256] = process.argv.slice(2);
  try {
    if (!text(path) || !text(build)) fail('Usage: node scripts/dev/tam-calendar-acceptance.mjs export|calendar|trials|polish-export|polish <directory-or-json> <build> [apk-sha256 for polish]');
    if (command === 'export') await exportRun(resolve(path), build);
    else if (command === 'polish-export') await exportPolish(resolve(path), build, apkSha256);
    else {
      const rows = JSON.parse(await readFile(path, 'utf8'));
      const options = { root: dirname(resolve(path)), build, apkSha256 };
      const summary = command === 'calendar' ? await scoreCalendar(rows, options) : command === 'trials' ? await summarizeTrials(rows, options) : command === 'polish' ? await scorePolish(rows, options) : fail('Unknown command');
      console.log(JSON.stringify(summary, null, 2));
      if (!summary.acceptanceComplete) process.exitCode = 1;
    }
  } catch (error) { console.error(error.message); process.exitCode = 2; }
}
