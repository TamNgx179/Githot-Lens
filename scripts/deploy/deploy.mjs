// CD candidate deploy (owner: Phát). Chạy trên VPS, trong thư mục repo:
//   node scripts/deploy/deploy.mjs --image ghcr.io/<owner>/githot-lens-backend:<sha> \
//     --env /opt/githot-lens/secrets/backend.env --compose-env deploy/.env.prod
// Thứ tự: preflight → pull image → kiểm RAM trống → chạy candidate (không nhận traffic) → readiness
// → tắt candidate → thay backend/worker → readiness → ghi image active. Candidate lỗi thì bản active
// giữ nguyên; bản mới lỗi sau khi thay thì tự quay về image trước. Không in secret hay log ứng dụng.
// Quay về thủ công (tuần 5), chỉ trong catalog 5 bản gần nhất:
//   node scripts/deploy/deploy.mjs --rollback [--to <image>] --env … --compose-env …
//   node scripts/deploy/deploy.mjs --releases --compose-env …
// Sau mỗi lần thay thành công, image của cùng repository không còn trong catalog bị xóa khỏi máy.
import { spawnSync } from 'node:child_process';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from './preflight.mjs';

export const COMPOSE_FILES = ['-f', 'compose.yaml', '-f', 'deploy/compose.prod.yaml', '-f', 'deploy/compose.candidate.yaml'];

/** LENS_EDGE=tunnel|host-proxy adds the shared-VPS overlay (no Caddy in compose, loopback-only backend). */
export function composeFiles(composeEnv) {
  return ['tunnel', 'host-proxy'].includes(composeEnv.LENS_EDGE) ? [...COMPOSE_FILES, '-f', 'deploy/compose.tunnel.yaml'] : COMPOSE_FILES;
}
/** Pinned reference only: a moving tag cannot be rolled back to reliably. */
const IMAGE = /^[a-z0-9][a-z0-9._/-]{0,200}(:[A-Za-z0-9._-]{1,128})?(@sha256:[a-f0-9]{64})?$/;
const READINESS = 'fetch("http://127.0.0.1:3000/v1/health/readiness").then(r=>r.json()).then(j=>process.exit(j.status==="ready"?0:1)).catch(()=>process.exit(1))';
export const MEMORY_MARGIN_MB = 64;
export const RELEASES_KEPT = 5;

export function imageIssue(image) {
  if (!image || !IMAGE.test(image)) return 'Image không hợp lệ';
  if (!image.includes('@sha256:') && (!/:[^/]+$/.test(image) || image.endsWith(':latest'))) return 'Image phải có tag cố định (không dùng latest) hoặc digest';
  return null;
}

/** MiB from a size like 256m / 1g used by compose mem_limit. */
export function megabytes(size) {
  const match = /^(\d+)([mg])$/i.exec(String(size).trim());
  if (!match) throw new Error('LENS_CANDIDATE_MEM phải dạng 256m hoặc 1g');
  return Number(match[1]) * (match[2].toLowerCase() === 'g' ? 1024 : 1);
}

export function memAvailableMb(meminfo) {
  const match = /^MemAvailable:\s+(\d+)\s+kB/m.exec(meminfo ?? '');
  return match ? Math.floor(Number(match[1]) / 1024) : null;
}

function ensureImage(io, image) {
  if (io.docker(['image', 'inspect', image]).status === 0) return true;
  io.log('Pull image…');
  return io.docker(['pull', image]).status === 0;
}

/** Recreates backend (+ worker when it was running) on `target` and proves readiness. */
function switcher(io, composeEnv) {
  const files = composeFiles(composeEnv);
  const compose = (args, env = {}) => io.docker(['compose', ...files, '--env-file', io.composeEnvPath, ...args], env);
  let services;
  const switchTo = (target) => {
    services ??= (compose(['ps', '--status', 'running', '-q', 'worker']).stdout ?? '').trim() ? ['backend', 'worker'] : ['backend'];
    const up = compose(['up', '-d', '--no-deps', '--wait', '--wait-timeout', '120', ...services], { LENS_BACKEND_IMAGE: target });
    return up.status === 0 && compose(['exec', '-T', 'backend', 'node', '-e', READINESS], { LENS_BACKEND_IMAGE: target }).status === 0;
  };
  return { compose, switchTo };
}

/** Images an operator can still roll back to: the active one, the one before it, then the catalog (≤5 in total). */
export function retainedImages(image, previous, releases = []) {
  return [...new Set([image, previous, ...releases.map((r) => r?.image)].filter(Boolean))].slice(0, RELEASES_KEPT);
}

const repository = (image) => image.replace(/@sha256:[a-f0-9]{64}$/, '').replace(/:[^/:]+$/, '');

/** Local tags of the release repositories that are no longer retained. Other repositories are never touched. */
export function staleImages(local, keep) {
  const repositories = new Set(keep.map(repository));
  return [...new Set(local)].filter((ref) => imageIssue(ref) === null && repositories.has(repository(ref)) && !keep.includes(ref));
}

/** Best effort: a failed removal (image still used, daemon busy) never fails the release. */
function prune(io, keep) {
  const local = [...new Set(keep.map(repository))].flatMap((repo) =>
    (io.docker(['image', 'ls', '--format', '{{.Repository}}:{{.Tag}}', repo]).stdout ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
  const removed = staleImages(local, keep).filter((ref) => io.docker(['image', 'rm', ref]).status === 0);
  if (removed.length) io.log(`Đã xóa ${removed.length} image cũ ngoài catalog.`);
  return removed;
}

/**
 * Orchestration with injected side effects so the decision logic is testable without Docker.
 * io.docker(args, env) → { status, stdout }; io.memAvailableMb() → number | null;
 * io.persist(image, previous, kind) writes the new active image; io.log(message).
 */
export async function deploy({ image, composeEnv, releases = [], io }) {
  const issue = imageIssue(image);
  if (issue) return { outcome: 'invalid_image', message: issue };
  const previous = composeEnv.LENS_BACKEND_IMAGE;
  if (previous === image) return { outcome: 'unchanged', active: image };
  const { compose, switchTo } = switcher(io, composeEnv);
  const candidateEnv = { LENS_CANDIDATE_IMAGE: image };

  if (!ensureImage(io, image)) return { outcome: 'pull_failed', active: previous };

  // The candidate runs next to the active backend; never stop the active one to make room.
  const needed = megabytes(composeEnv.LENS_CANDIDATE_MEM || '256m') + MEMORY_MARGIN_MB;
  const available = io.memAvailableMb();
  if (available === null || available < needed) {
    return { outcome: 'insufficient_memory', active: previous, message: `Cần ≥${needed} MiB RAM trống, hiện ${available ?? 'không đọc được'} MiB` };
  }

  const removeCandidate = () => compose(['--profile', 'candidate', 'rm', '-sfv', 'backend-candidate'], candidateEnv);
  io.log('Chạy candidate và chờ readiness…');
  const started = compose(['--profile', 'candidate', 'up', '-d', '--no-deps', '--wait', '--wait-timeout', '120', 'backend-candidate'], candidateEnv);
  const ready = started.status === 0 &&
    compose(['--profile', 'candidate', 'exec', '-T', 'backend-candidate', 'node', '-e', READINESS], candidateEnv).status === 0;
  // Free the candidate's memory before the switch either way.
  removeCandidate();
  if (!ready) return { outcome: 'candidate_failed', active: previous };

  io.log('Thay backend/worker sang image mới…');
  if (switchTo(image)) {
    io.persist(image, previous, 'deploy');
    prune(io, retainedImages(image, previous, releases));
    return { outcome: 'switched', active: image, previous };
  }
  if (!previous) return { outcome: 'rollback_failed', active: null, message: 'Không có image trước để quay về' };
  io.log('Bản mới không ready sau khi thay; quay về image trước…');
  return switchTo(previous) ? { outcome: 'rolled_back', active: previous } : { outcome: 'rollback_failed', active: null };
}

/** Default target = what ran right before the active release; an explicit one must be in the catalog. */
export function rollbackTarget(releases, active, requested) {
  const known = [...new Set(releases.map((r) => r?.image).filter((image) => image && image !== active))];
  if (requested) return known.includes(requested) ? requested : null;
  const before = releases.find((r) => r?.image === active)?.previous;
  return before && before !== active && imageIssue(before) === null ? before : known[0] ?? null;
}

/**
 * Manual rollback to a release that already ran here. No candidate run: the target passed readiness
 * before and low memory may be the reason for rolling back. If the target is not ready, the release
 * that was active is started again; the env file only changes after a proven switch.
 */
export async function rollback({ to, composeEnv, releases = [], io }) {
  const active = composeEnv.LENS_BACKEND_IMAGE;
  if (!active) return { outcome: 'no_active', active: null, message: 'Chưa có LENS_BACKEND_IMAGE đang chạy' };
  if (to !== undefined && imageIssue(to)) return { outcome: 'invalid_image', active, message: imageIssue(to) };
  const target = rollbackTarget(releases, active, to);
  if (!target) return { outcome: 'no_target', active, message: to ? 'Image không nằm trong catalog các bản đã chạy' : 'Catalog chưa có bản trước để quay về' };
  if (!ensureImage(io, target)) return { outcome: 'pull_failed', active };
  const { switchTo } = switcher(io, composeEnv);
  io.log('Quay về bản đã chọn và chờ readiness…');
  if (switchTo(target)) {
    io.persist(target, active, 'rollback');
    prune(io, retainedImages(target, active, releases));
    return { outcome: 'reverted', active: target, previous: active };
  }
  io.log('Bản quay về không ready; khởi động lại bản đang dùng…');
  return switchTo(active) ? { outcome: 'revert_failed', active } : { outcome: 'rollback_failed', active: null };
}

/** Rewrites only LENS_BACKEND_IMAGE, atomically; other lines (secrets) are copied untouched. */
export function withActiveImage(text, image) {
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((line) => /^\s*LENS_BACKEND_IMAGE\s*=/.test(line));
  if (index >= 0) lines[index] = `LENS_BACKEND_IMAGE=${image}`;
  else lines.splice(lines.at(-1) === '' ? lines.length - 1 : lines.length, 0, `LENS_BACKEND_IMAGE=${image}`);
  return lines.join('\n');
}

export function appendRelease(releases, entry) {
  return [entry, ...releases].slice(0, RELEASES_KEPT);
}

function argument(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

export function readReleases(path) {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    return Array.isArray(parsed) ? parsed.filter((r) => r && typeof r.image === 'string') : [];
  } catch { return []; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const image = argument('--image'), backendEnv = argument('--env'), composeEnvPath = resolve(root, argument('--compose-env') || 'deploy/.env.prod');
  const rollingBack = process.argv.includes('--rollback'), to = argument('--to');
  const exitCodes = { switched: 0, unchanged: 0, reverted: 0, rolled_back: 1, candidate_failed: 1, insufficient_memory: 1, pull_failed: 1, invalid_image: 1,
    no_active: 1, no_target: 1, revert_failed: 1, rollback_failed: 2 };
  const releasesPath = resolve(dirname(composeEnvPath), '.releases.json');
  try {
    if (process.argv.includes('--releases')) {
      // Image references only: no secrets live in the catalog.
      const active = parseEnv(readFileSync(composeEnvPath, 'utf8')).LENS_BACKEND_IMAGE;
      console.log(`[deploy] active: ${active ?? 'chưa có'}`);
      for (const r of readReleases(releasesPath)) console.log(`[deploy] ${r.at ?? '?'} ${r.kind ?? 'deploy'} ${r.image}${r.image === active ? ' (active)' : ''}`);
    } else {
      if (!backendEnv) throw Object.assign(new Error(), { code: 'Cần --env <backend.env>' });
      const preflight = spawnSync(process.execPath, [resolve(root, 'scripts/deploy/preflight.mjs'), '--env', backendEnv, '--compose-env', composeEnvPath], { cwd: root, stdio: 'inherit' });
      if (preflight.status !== 0) throw Object.assign(new Error(), { code: 'preflight FAIL' });
      const releases = readReleases(releasesPath);
      const io = {
        composeEnvPath,
        // Docker output is not echoed: container logs may contain request data.
        docker: (args, env = {}) => spawnSync('docker', args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } }),
        memAvailableMb: () => { try { return memAvailableMb(readFileSync('/proc/meminfo', 'utf8')); } catch { return null; } },
        persist(next, previous, kind) {
          const temp = `${composeEnvPath}.tmp`;
          writeFileSync(temp, withActiveImage(readFileSync(composeEnvPath, 'utf8'), next), { mode: 0o600 });
          renameSync(temp, composeEnvPath);
          const catalog = `${releasesPath}.tmp`;
          writeFileSync(catalog, JSON.stringify(appendRelease(releases, { image: next, previous: previous ?? null, kind, at: new Date().toISOString() }), null, 2), { mode: 0o600 });
          renameSync(catalog, releasesPath);
        },
        log: (message) => console.log(`[deploy] ${message}`),
      };
      const composeEnv = parseEnv(readFileSync(composeEnvPath, 'utf8'));
      const result = rollingBack ? await rollback({ to, composeEnv, releases, io }) : await deploy({ image, composeEnv, releases, io });
      console.log(`[deploy] Kết quả: ${result.outcome}${result.message ? ` (${result.message})` : ''}; active: ${result.active ?? 'KHÔNG XÁC ĐỊNH — cần xử lý tay'}`);
      process.exitCode = exitCodes[result.outcome] ?? 1;
    }
  } catch (error) {
    console.error(`[deploy] Dừng, không thay đổi bản đang chạy: ${error?.code ?? 'lỗi đọc input'}`);
    process.exitCode = 1;
  }
}
