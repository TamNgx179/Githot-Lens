// Deploy preflight (owner: Phát). Fail closed: any issue blocks the deploy.
//   node scripts/deploy/preflight.mjs --compose                 # CI: kiểm topology compose prod (không cần Docker daemon)
//   node scripts/deploy/preflight.mjs --env /opt/githot-lens/secrets/backend.env --compose-env deploy/.env.prod
// Không in giá trị secret, chỉ in tên biến/lỗi.
import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PRIVATE_SERVICES = ['mongo', 'mongo-init', 'redis'];
/** Set by compose files themselves; anything else in backend/worker env must come from the prod env file. */
const COMPOSE_SET_KEYS = new Set(['HOST', 'PORT', 'MONGODB_URI', 'REDIS_URL', 'NODE_ENV', 'NODE_OPTIONS', 'LENS_RELEASE_IMAGE', 'ANDROID_DOWNLOAD_DIR']);
export const PREFLIGHT_MARKER = 'LENS_PREFLIGHT_MARKER';

/**
 * Checks the merged `docker compose config --format json` of compose.yaml + deploy/compose.prod.yaml.
 * `edge: 'tunnel'` / `'host-proxy'` (deploy/compose.tunnel.yaml): no Caddy in compose; backend may publish on
 * loopback only. host-proxy = the host's own reverse proxy serves the public domain to that loopback port.
 */
export function composeIssues(config, { edge = 'caddy' } = {}) {
  const issues = [];
  const loopback = edge === 'tunnel' || edge === 'host-proxy';
  const services = config?.services ?? {};
  const networks = config?.networks ?? {};
  for (const name of PRIVATE_SERVICES) {
    const service = services[name];
    if (!service) { issues.push(`Thiếu service ${name}`); continue; }
    if (service.ports?.length) issues.push(`${name} không được publish port`);
    for (const network of Object.keys(service.networks ?? {})) {
      if (!networks[network]?.internal) issues.push(`${name} chỉ được nằm trong mạng internal (đang có ${network})`);
    }
  }
  const backend = services.backend;
  if (!backend) issues.push('Thiếu service backend');
  else {
    if (loopback) {
      if ((backend.ports ?? []).some(p => p.host_ip !== '127.0.0.1')) issues.push('backend chỉ được publish trên 127.0.0.1 (SSH tunnel)');
    } else if (backend.ports?.length) issues.push('backend không publish port ra host; đi qua Caddy');
    if (backend.environment?.NODE_ENV !== 'production') issues.push('backend cần NODE_ENV=production');
    if (!/^redis:\/\/:[^@]+@/.test(backend.environment?.REDIS_URL ?? '')) issues.push('backend REDIS_URL phải có mật khẩu');
  }
  for (const name of ['backend', 'worker']) {
    const environment = services[name]?.environment;
    if (!environment) continue;
    if (!(PREFLIGHT_MARKER in environment)) issues.push(`${name} không nạp LENS_BACKEND_ENV_FILE`);
    const leaked = Object.keys(environment).filter(key => key !== PREFLIGHT_MARKER && !COMPOSE_SET_KEYS.has(key));
    if (leaked.length) issues.push(`${name} còn nạp env dev (apps/backend/.env); dùng env_file: !override (${leaked.length} biến)`);
  }
  const codexMount = codexSecretMount(backend);
  if (codexMount && services.worker) {
    const workerMount = codexSecretMount(services.worker);
    if (!workerMount || workerMount.source !== codexMount.source) issues.push(`worker thiếu mount Codex ${CODEX_SECRET_TARGET} giống backend (worker gọi AI)`);
    else if (workerMount.read_only) issues.push('worker phải mount Codex read-write như backend (refresh token xoay vòng)');
  }
  const firebaseMount = firebaseSecretMount(backend);
  if (firebaseMount && services.worker) {
    const workerMount = firebaseSecretMount(services.worker);
    if (!workerMount || workerMount.source !== firebaseMount.source) issues.push(`worker thiếu mount Firebase ${FIREBASE_SECRET_TARGET} giống backend (worker gửi push)`);
  }
  for (const name of ['backend', 'worker']) {
    const mount = firebaseSecretMount(services[name]);
    if (mount && !mount.read_only) issues.push(`${name} phải mount Firebase read-only`);
  }
  if (!JSON.stringify(services.redis?.command ?? '').includes('--requirepass')) issues.push('redis cần --requirepass');
  const caddy = services.caddy;
  if (loopback) {
    if (caddy) issues.push('Chế độ tunnel không chạy caddy (80/443 thuộc hệ thống khác)');
  } else if (!caddy) issues.push('Thiếu service caddy (TLS)');
  else {
    const published = (caddy.ports ?? []).map(p => Number(p.published));
    if (published.some(p => p !== 80 && p !== 443) || !published.includes(443)) issues.push('caddy chỉ được publish 80/443');
  }
  const candidate = services['backend-candidate'];
  if (candidate) {
    // Candidate is a readiness probe, never an entry point; it must also fit the small VPS.
    if (candidate.ports?.length) issues.push('backend-candidate không được publish port');
    if (Object.keys(candidate.networks ?? {}).includes('edge')) issues.push('backend-candidate không được ở mạng edge');
    if (!candidate.mem_limit) issues.push('backend-candidate cần mem_limit');
    if (!(PREFLIGHT_MARKER in (candidate.environment ?? {}))) issues.push('backend-candidate không nạp LENS_BACKEND_ENV_FILE');
  }
  for (const [name, service] of Object.entries(services)) {
    if (name !== 'caddy' && name !== 'backend-candidate' && service.ports?.length && !PRIVATE_SERVICES.includes(name) && name !== 'backend') issues.push(`${name} không được publish port`);
  }
  return issues;
}

const CODEX_SECRET_TARGET = '/run/secrets/codex';
export const FIREBASE_SECRET_TARGET = '/run/secrets/firebase';

function codexSecretMount(service) {
  return (service?.volumes ?? []).find(volume => volume?.target === CODEX_SECRET_TARGET);
}

function firebaseSecretMount(service) {
  return (service?.volumes ?? []).find(volume => volume?.target === FIREBASE_SECRET_TARGET);
}

export function parseEnv(text) {
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (match && !line.trimStart().startsWith('#')) env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return env;
}

/**
 * Production backend env. `fs` is injectable for tests: { exists(path), mode(path) } where mode
 * returns permission bits or undefined when the platform has no POSIX modes.
 */
export function backendEnvIssues(env, fs, { edge = 'caddy' } = {}) {
  const issues = [];
  // Tunnel demo: compose sets MONGODB_URI, there is no public auth URL/web origin, AI may stay off.
  // host-proxy is public (store build): auth links need the real HTTPS URL and the limiter needs the proxy hop.
  const required = edge === 'tunnel' ? ['JWT_ACCESS_SECRET']
    : edge === 'host-proxy' ? ['JWT_ACCESS_SECRET', 'PUBLIC_AUTH_URL']
    : ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'PUBLIC_AUTH_URL', 'WEB_ORIGINS', 'AI_PROVIDER'];
  if (edge !== 'tunnel' && env.TRUST_PROXY_HOPS !== '1') issues.push(`${edge} cần TRUST_PROXY_HOPS=1 (rate limit theo IP thật sau proxy)`);
  if (edge !== 'host-proxy' && edge !== 'caddy' && env.TRUST_PROXY_HOPS && env.TRUST_PROXY_HOPS !== '0') issues.push('TRUST_PROXY_HOPS chỉ đặt khi có reverse proxy phía trước');
  for (const name of required) if (!env[name]) issues.push(`Thiếu ${name}`);
  if (env.JWT_ACCESS_SECRET && env.JWT_ACCESS_SECRET.length < 32) issues.push('JWT_ACCESS_SECRET cần ≥32 ký tự');
  for (const name of ['PUBLIC_AUTH_URL', 'GOOGLE_OAUTH_REDIRECT_URI', 'CALENDAR_WEBHOOK_URL']) {
    const value = env[name];
    if (value && (!value.startsWith('https://') || /\.example(\/|$|:)/.test(value))) issues.push(`${name} phải là HTTPS domain thật`);
  }
  for (const origin of (env.WEB_ORIGINS ?? '').split(',').map(s => s.trim()).filter(Boolean)) {
    if (!origin.startsWith('https://') || origin.includes('.example')) issues.push('WEB_ORIGINS chỉ chứa origin HTTPS thật');
  }
  if (/127\.0\.0\.1|localhost/.test(env.MONGODB_URI ?? '')) issues.push('MONGODB_URI không trỏ localhost trong container');
  const provider = env.AI_PROVIDER;
  if (provider === 'fake') issues.push('AI_PROVIDER=fake bị cấm ở production');
  else if (provider === 'gemini') {
    for (const name of ['GEMINI_API_KEY', 'GEMINI_MODEL']) if (!env[name]) issues.push(`AI_PROVIDER=gemini cần ${name}`);
  } else if (provider === 'codex') {
    const file = env.CODEX_AUTH_FILE;
    if (!env.CODEX_MODEL) issues.push('AI_PROVIDER=codex cần CODEX_MODEL');
    if (!file || !file.startsWith('/')) issues.push('CODEX_AUTH_FILE phải là đường dẫn tuyệt đối trong container');
  } else if (provider === 'groq') {
    for (const name of ['GROQ_API_KEY', 'GROQ_MODEL']) if (!env[name]) issues.push(`AI_PROVIDER=groq cần ${name}`);
  } else if (provider) issues.push('AI_PROVIDER phải là gemini/codex/groq');
  if (env.AI_FALLBACK_PROVIDER) {
    if (env.AI_FALLBACK_PROVIDER === 'gemini') {
      if (provider !== 'codex') issues.push('AI_FALLBACK_PROVIDER=gemini chỉ dùng khi provider chính là codex');
      else for (const name of ['GEMINI_API_KEY', 'GEMINI_MODEL']) if (!env[name]) issues.push(`AI_FALLBACK_PROVIDER=gemini cần ${name}`);
    } else if (env.AI_FALLBACK_PROVIDER !== 'groq' || provider === 'groq') issues.push('AI_FALLBACK_PROVIDER chỉ nhận groq (provider chính gemini/codex) hoặc gemini (provider chính codex)');
    else for (const name of ['GROQ_API_KEY', 'GROQ_MODEL']) if (!env[name]) issues.push(`AI_FALLBACK_PROVIDER=groq cần ${name}`);
  }
  for (const name of provider ? ['AI_PROVIDER_CALLS_PER_DAY', 'AI_USER_CALLS_PER_DAY'] : []) {
    if (!env[name] || !(Number(env[name]) > 0)) issues.push(`${name} cần > 0 ở production (chặn vượt budget)`);
  }
  if (env.FCM_ENABLED === 'true') {
    // Đường dẫn trong container; file thật trên host kiểm bằng firebaseFileIssues (FIREBASE_CREDENTIALS_DIR).
    const credentials = env.GOOGLE_APPLICATION_CREDENTIALS ?? '';
    if (!credentials.startsWith(FIREBASE_SECRET_TARGET + '/') || credentials.includes('..')) issues.push(`FCM_ENABLED=true cần GOOGLE_APPLICATION_CREDENTIALS=${FIREBASE_SECRET_TARGET}/<file>.json`);
  }
  return issues;
}

/** Compose-level env (deploy/.env.prod) and host secret files. */
export function composeEnvIssues(env, fs) {
  const issues = [];
  if (env.LENS_EDGE && !['caddy', 'tunnel', 'host-proxy'].includes(env.LENS_EDGE)) issues.push('LENS_EDGE chỉ nhận caddy/tunnel/host-proxy');
  // compose.prod.yaml interpolates these even when Caddy does not run; a missing value breaks every compose call.
  for (const name of ['LENS_DOMAIN', 'LENS_ACME_EMAIL']) if (!env[name]) issues.push(`Thiếu ${name} (chế độ không dùng Caddy compose vẫn cần giá trị giữ chỗ)`);
  if (env.LENS_EDGE !== 'tunnel') {
    if (!env.LENS_DOMAIN || env.LENS_DOMAIN.includes('.example')) issues.push('LENS_DOMAIN phải là domain thật');
    // host-proxy: the host's proxy owns certificates, so only compose Caddy needs an ACME email.
    if (env.LENS_EDGE !== 'host-proxy' && (!env.LENS_ACME_EMAIL || env.LENS_ACME_EMAIL.includes('.example'))) issues.push('LENS_ACME_EMAIL phải là email thật');
  }
  if (!env.REDIS_PASSWORD || env.REDIS_PASSWORD.length < 32) issues.push('REDIS_PASSWORD cần ≥32 ký tự');
  const backendEnv = env.LENS_BACKEND_ENV_FILE;
  if (!backendEnv || !isAbsolute(backendEnv)) issues.push('LENS_BACKEND_ENV_FILE phải là đường dẫn tuyệt đối');
  else if (fs) {
    if (!fs.exists(backendEnv)) issues.push('LENS_BACKEND_ENV_FILE không tồn tại');
    else if ((fs.mode(backendEnv) ?? 0) & 0o077) issues.push('LENS_BACKEND_ENV_FILE phải chmod 600');
  }
  return issues;
}

/** Public auth links must point at the domain the proxy actually serves. */
export function publicUrlIssues(backendEnv, composeEnv) {
  if (composeEnv.LENS_EDGE === 'tunnel' || !backendEnv.PUBLIC_AUTH_URL || !composeEnv.LENS_DOMAIN) return [];
  try {
    return new URL(backendEnv.PUBLIC_AUTH_URL).hostname === composeEnv.LENS_DOMAIN ? [] : ['PUBLIC_AUTH_URL phải nằm trên LENS_DOMAIN'];
  } catch { return ['PUBLIC_AUTH_URL không hợp lệ']; }
}

/**
 * Admin web is served by the API at https://LENS_DOMAIN/admin/. The web session only accepts exact
 * HTTPS origins, so that origin must be in WEB_ORIGINS; a loopback tunnel has no HTTPS origin.
 */
export function adminUiIssues(backendEnv, composeEnv) {
  if (backendEnv.LENS_ADMIN_UI !== 'true') return [];
  if (composeEnv.LENS_EDGE === 'tunnel') return ['LENS_ADMIN_UI cần origin HTTPS công khai; không bật ở chế độ tunnel'];
  const origin = composeEnv.LENS_DOMAIN ? 'https://' + composeEnv.LENS_DOMAIN : '';
  const origins = (backendEnv.WEB_ORIGINS ?? '').split(',').map(value => value.trim());
  return origin && origins.includes(origin) ? [] : ['LENS_ADMIN_UI=true cần WEB_ORIGINS chứa https://LENS_DOMAIN'];
}

export function codexFileIssues(path, fs) {
  if (!fs.exists(path)) return ['Chưa có auth.json của Codex (chạy `codex login` rồi copy vào CODEX_AUTH_DIR)'];
  return (fs.mode(path) ?? 0) & 0o077 ? ['auth.json của Codex phải chmod 600'] : [];
}

/** Host copy of the service account behind GOOGLE_APPLICATION_CREDENTIALS (container path). */
export function firebaseFileIssues(credentials, hostDir, fs) {
  const path = resolve(hostDir, credentials.slice(FIREBASE_SECRET_TARGET.length + 1));
  if (!fs.exists(path)) return ['Chưa có file service account Firebase trong FIREBASE_CREDENTIALS_DIR'];
  return (fs.mode(path) ?? 0) & 0o077 ? ['Service account Firebase phải chmod 600'] : [];
}

const realFs = {
  exists: path => { try { statSync(path); return true; } catch { return false; } },
  mode: path => (process.platform === 'win32' ? undefined : statSync(path).mode & 0o777),
};

function argument(name) {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
}

function run(root) {
  const issues = [];
  if (process.argv.includes('--compose')) {
    // compose.yaml requires apps/backend/.env; CI has none, so lend the example only for parsing.
    const devEnv = resolve(root, 'apps/backend/.env');
    const prodEnv = resolve(tmpdir(), `lens-preflight-${process.pid}.env`);
    writeFileSync(prodEnv, `${PREFLIGHT_MARKER}=1
`);
    const lent = !realFs.exists(devEnv);
    if (lent) copyFileSync(resolve(root, 'apps/backend/.env.example'), devEnv);
    let result;
    try {
      const tunnel = process.argv.includes('--tunnel') ? ['-f', 'deploy/compose.tunnel.yaml'] : [];
      result = spawnSync('docker', ['compose', '-f', 'compose.yaml', '-f', 'deploy/compose.prod.yaml', ...tunnel, '-f', 'deploy/compose.candidate.yaml',
        '--profile', 'calendar', '--profile', 'candidate', 'config', '--format', 'json'], {
      cwd: root, encoding: 'utf8', windowsHide: true,
      env: { ...process.env, REDIS_PASSWORD: 'x'.repeat(32), LENS_DOMAIN: 'ci.invalid', LENS_ACME_EMAIL: 'ci@ci.invalid',
        LENS_BACKEND_ENV_FILE: prodEnv },
      });
    } finally {
      if (lent) rmSync(devEnv, { force: true });
      rmSync(prodEnv, { force: true });
    }
    if (result.status !== 0) issues.push('docker compose config lỗi: ' + (result.stderr || '').split('\n')[0]);
    else issues.push(...composeIssues(JSON.parse(result.stdout), { edge: process.argv.includes('--tunnel') ? 'tunnel' : 'caddy' }));
  }
  const backendEnv = argument('--env');
  if (backendEnv) {
    const env = parseEnv(readFileSync(backendEnv, 'utf8'));
    const composeEnvPath = argument('--compose-env');
    const composeEnv = composeEnvPath ? parseEnv(readFileSync(composeEnvPath, 'utf8')) : {};
    issues.push(...backendEnvIssues(env, realFs, { edge: composeEnv.LENS_EDGE }), ...publicUrlIssues(env, composeEnv), ...adminUiIssues(env, composeEnv));
    if (composeEnvPath) {
      issues.push(...composeEnvIssues(composeEnv, realFs));
      if (env.AI_PROVIDER === 'codex') issues.push(...codexFileIssues(resolve(composeEnv.CODEX_AUTH_DIR || '/opt/githot-lens/secrets/codex', 'auth.json'), realFs));
      if (env.FCM_ENABLED === 'true' && (env.GOOGLE_APPLICATION_CREDENTIALS ?? '').startsWith(FIREBASE_SECRET_TARGET + '/')) {
        issues.push(...firebaseFileIssues(env.GOOGLE_APPLICATION_CREDENTIALS, composeEnv.FIREBASE_CREDENTIALS_DIR || '/opt/githot-lens/secrets/firebase', realFs));
      }
    }
  }
  if (!process.argv.includes('--compose') && !backendEnv) issues.push('Cần --compose hoặc --env <file>');
  return issues;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  try {
    const issues = run(root);
    if (issues.length) { console.error('Deploy preflight: FAIL\n- ' + issues.join('\n- ')); process.exitCode = 1; }
    else console.log('Deploy preflight: PASS (cấu hình tĩnh; chưa chứng minh VPS/TLS hoạt động)');
  } catch (error) { console.error('Deploy preflight: không đọc được input; fail closed: ' + (error?.code ?? 'error')); process.exitCode = 1; }
}
