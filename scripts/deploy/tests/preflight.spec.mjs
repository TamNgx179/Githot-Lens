import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { adminUiIssues, backendEnvIssues, codexFileIssues, composeEnvIssues, composeIssues, firebaseFileIssues, parseEnv, publicUrlIssues } from '../preflight.mjs';

const prodCompose = () => ({
  networks: { private: { internal: true }, outbound: {}, edge: {} },
  services: {
    mongo: { networks: { private: null } },
    'mongo-init': { networks: { private: null } },
    redis: { command: ['sh', '-c', 'redis-server --requirepass "$REDIS_PASSWORD"'], networks: { private: null } },
    backend: { environment: { NODE_ENV: 'production', REDIS_URL: 'redis://:pw@redis:6379', LENS_PREFLIGHT_MARKER: '1' }, networks: { private: null, edge: null } },
    caddy: { ports: [{ published: '80' }, { published: '443' }], networks: { edge: null } },
  },
});

test('prod compose topology passes; dev topology is rejected', () => {
  assert.deepEqual(composeIssues(prodCompose()), []);
  const dev = prodCompose();
  dev.services.backend = { environment: { REDIS_URL: 'redis://redis:6379' }, ports: [{ published: '3000' }] };
  dev.services.redis.command = ['redis-server'];
  dev.services.mongo.ports = [{ published: '27017' }];
  delete dev.services.caddy;
  const issues = composeIssues(dev).join('\n');
  for (const expected of ['mongo không được publish', 'backend không publish', 'NODE_ENV', 'REDIS_URL', 'requirepass', 'caddy']) assert.match(issues, new RegExp(expected));
});

test('dev env file leaking into backend/worker is rejected', () => {
  const config = prodCompose();
  config.services.backend.environment.JWT_ACCESS_SECRET = 'dev-secret';
  config.services.worker = { environment: { NODE_ENV: 'production' } };
  const issues = composeIssues(config).join('\n');
  assert.match(issues, /backend còn nạp env dev/);
  assert.match(issues, /worker không nạp LENS_BACKEND_ENV_FILE/);
  assert.doesNotMatch(issues, /dev-secret/);
});

test('redis on a non-internal network is rejected', () => {
  const config = prodCompose();
  config.services.redis.networks = { outbound: null };
  assert.match(composeIssues(config).join(), /redis chỉ được nằm trong mạng internal/);
});

const goodEnv = {
  MONGODB_URI: 'mongodb://mongo:27017/githot_lens?replicaSet=rs0', JWT_ACCESS_SECRET: 's'.repeat(32),
  PUBLIC_AUTH_URL: 'https://api.lens.vn/v1/auth/action', WEB_ORIGINS: 'https://lens.vn', AI_PROVIDER: 'codex',
  CODEX_MODEL: 'm', CODEX_AUTH_FILE: '/run/secrets/codex/auth.json', AI_PROVIDER_CALLS_PER_DAY: '500', AI_USER_CALLS_PER_DAY: '40',
  TRUST_PROXY_HOPS: '1',
};

test('backend env: valid codex config passes, unsafe values fail without printing secrets', () => {
  assert.deepEqual(backendEnvIssues(goodEnv), []);
  const issues = backendEnvIssues({ ...goodEnv, JWT_ACCESS_SECRET: 'short-secret-value', AI_PROVIDER: 'fake',
    PUBLIC_AUTH_URL: 'https://api.githotlens.example/v1', WEB_ORIGINS: 'http://lens.vn', AI_USER_CALLS_PER_DAY: '0' }).join('\n');
  for (const expected of ['JWT_ACCESS_SECRET', 'fake', 'PUBLIC_AUTH_URL', 'WEB_ORIGINS', 'AI_USER_CALLS_PER_DAY']) assert.match(issues, new RegExp(expected));
  assert.doesNotMatch(issues, /short-secret-value/);
  assert.match(backendEnvIssues({ ...goodEnv, AI_PROVIDER: 'gemini' }).join(), /GEMINI_API_KEY/);
});

test('compose env and secret files: permissions and placeholders', () => {
  const fs = { exists: () => true, mode: () => 0o644 };
  const issues = composeEnvIssues({ LENS_DOMAIN: 'api.your-domain.example', REDIS_PASSWORD: 'short', LENS_BACKEND_ENV_FILE: '/opt/x/backend.env' }, fs).join('\n');
  for (const expected of ['LENS_DOMAIN', 'LENS_ACME_EMAIL', 'REDIS_PASSWORD', 'chmod 600']) assert.match(issues, new RegExp(expected));
  assert.deepEqual(codexFileIssues('/x/auth.json', { exists: () => true, mode: () => 0o600 }), []);
  assert.match(codexFileIssues('/x/auth.json', { exists: () => false, mode: () => 0 }).join(), /codex login/);
});

test('parseEnv ignores comments and strips quotes', () => {
  assert.deepEqual(parseEnv('# A=1\nB="two"\nC = three\n'), { B: 'two', C: 'three' });
});

test('candidate service must stay off the edge network, unpublished and memory-limited', () => {
  const config = prodCompose();
  config.services['backend-candidate'] = { environment: { LENS_PREFLIGHT_MARKER: '1' }, networks: { private: null, outbound: null }, mem_limit: '256m' };
  assert.deepEqual(composeIssues(config), []);
  config.services['backend-candidate'] = { environment: {}, networks: { edge: null }, ports: [{ published: '3001' }] };
  const issues = composeIssues(config).join('\n');
  for (const expected of ['backend-candidate không được publish', 'mạng edge', 'mem_limit', 'LENS_BACKEND_ENV_FILE']) assert.match(issues, new RegExp(expected));
});

test('worker must share the backend Codex auth mount read-write', () => {
  const mount = { type: 'bind', source: '/opt/githot-lens/secrets/codex', target: '/run/secrets/codex' };
  const config = prodCompose();
  config.services.backend.volumes = [mount];
  config.services.worker = { environment: { LENS_PREFLIGHT_MARKER: '1' }, networks: { private: null, outbound: null } };
  assert.match(composeIssues(config).join(), /worker thiếu mount Codex/);
  config.services.worker.volumes = [{ ...mount, read_only: true }];
  assert.match(composeIssues(config).join(), /worker phải mount Codex read-write/);
  config.services.worker.volumes = [mount];
  assert.deepEqual(composeIssues(config), []);
});

test('FCM: credentials path is the read-only Firebase mount, shared by worker, file on host is 600', () => {
  assert.deepEqual(backendEnvIssues({ ...goodEnv, FCM_ENABLED: 'true', GOOGLE_APPLICATION_CREDENTIALS: '/run/secrets/firebase/sa.json' }), []);
  for (const value of [undefined, 'relative.json', '/srv/secrets/sa.json', '/run/secrets/firebase/../codex/auth.json']) {
    assert.match(backendEnvIssues({ ...goodEnv, FCM_ENABLED: 'true', GOOGLE_APPLICATION_CREDENTIALS: value }).join(), /GOOGLE_APPLICATION_CREDENTIALS=\/run\/secrets\/firebase/);
  }
  assert.deepEqual(firebaseFileIssues('/run/secrets/firebase/sa.json', '/h/fb', { exists: () => true, mode: () => 0o600 }), []);
  assert.match(firebaseFileIssues('/run/secrets/firebase/sa.json', '/h/fb', { exists: () => false, mode: () => 0 }).join(), /Chưa có/);
  assert.match(firebaseFileIssues('/run/secrets/firebase/sa.json', '/h/fb', { exists: () => true, mode: () => 0o644 }).join(), /chmod 600/);
  const mount = { type: 'bind', source: '/h/fb', target: '/run/secrets/firebase', read_only: true };
  const config = prodCompose();
  config.services.backend.volumes = [mount];
  config.services.worker = { environment: { LENS_PREFLIGHT_MARKER: '1' }, networks: { private: null, outbound: null } };
  assert.match(composeIssues(config).join(), /worker thiếu mount Firebase/);
  config.services.worker.volumes = [{ ...mount, read_only: false }];
  assert.match(composeIssues(config).join(), /worker phải mount Firebase read-only/);
  config.services.worker.volumes = [mount];
  assert.deepEqual(composeIssues(config), []);
});

test('backend env: groq as provider or opt-in fallback needs its own key/model', () => {
  const gemini = { ...goodEnv, AI_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm' };
  assert.deepEqual(backendEnvIssues({ ...gemini, AI_FALLBACK_PROVIDER: 'groq', GROQ_API_KEY: 'k', GROQ_MODEL: 'm' }), []);
  assert.match(backendEnvIssues({ ...gemini, AI_FALLBACK_PROVIDER: 'groq' }).join(), /AI_FALLBACK_PROVIDER=groq cần GROQ_API_KEY/);
  assert.match(backendEnvIssues({ ...goodEnv, AI_PROVIDER: 'groq' }).join(), /AI_PROVIDER=groq cần GROQ_MODEL/);
  assert.match(backendEnvIssues({ ...goodEnv, AI_PROVIDER: 'groq', GROQ_API_KEY: 'k', GROQ_MODEL: 'm', AI_FALLBACK_PROVIDER: 'groq' }).join(), /AI_FALLBACK_PROVIDER chỉ nhận groq/);
  // Week 5: Gemini may back up Codex only, and needs its key and chat model.
  const codex = { ...goodEnv, AI_PROVIDER: 'codex', CODEX_MODEL: 'c', CODEX_AUTH_FILE: '/run/secrets/codex/auth.json' };
  assert.deepEqual(backendEnvIssues({ ...codex, AI_FALLBACK_PROVIDER: 'gemini', GEMINI_API_KEY: 'k', GEMINI_MODEL: 'm' }), backendEnvIssues(codex));
  assert.match(backendEnvIssues({ ...codex, AI_FALLBACK_PROVIDER: 'gemini', GEMINI_API_KEY: 'k' }).join(), /AI_FALLBACK_PROVIDER=gemini cần GEMINI_MODEL/);
  assert.match(backendEnvIssues({ ...gemini, AI_FALLBACK_PROVIDER: 'gemini' }).join(), /chỉ dùng khi provider chính là codex/);
});

test('tunnel edge: no caddy, backend only on loopback, relaxed public URL/AI requirements', () => {
  const config = prodCompose();
  delete config.services.caddy;
  config.services.backend.ports = [{ host_ip: '127.0.0.1', published: '3100', target: 3000 }];
  assert.deepEqual(composeIssues(config, { edge: 'tunnel' }), []);
  config.services.backend.ports = [{ host_ip: '0.0.0.0', published: '3100', target: 3000 }];
  assert.match(composeIssues(config, { edge: 'tunnel' }).join(), /127\.0\.0\.1/);
  config.services.backend.ports = [];
  config.services.caddy = { ports: [{ published: '443' }] };
  assert.match(composeIssues(config, { edge: 'tunnel' }).join(), /không chạy caddy/);
  assert.match(composeIssues(prodCompose(), { edge: 'tunnel' }).join(), /không chạy caddy/);
  assert.deepEqual(backendEnvIssues({ JWT_ACCESS_SECRET: 's'.repeat(32) }, undefined, { edge: 'tunnel' }), []);
  assert.match(backendEnvIssues({ JWT_ACCESS_SECRET: 's'.repeat(32) }).join(), /PUBLIC_AUTH_URL/);
  assert.match(backendEnvIssues({ JWT_ACCESS_SECRET: 's'.repeat(32), AI_PROVIDER: 'gemini' }, undefined, { edge: 'tunnel' }).join(), /GEMINI_API_KEY/);
  const fs = { exists: () => true, mode: () => 0o600 };
  assert.deepEqual(composeEnvIssues({ LENS_EDGE: 'tunnel', LENS_DOMAIN: 'tunnel.invalid', LENS_ACME_EMAIL: 'x@tunnel.invalid', REDIS_PASSWORD: 'x'.repeat(32), LENS_BACKEND_ENV_FILE: '/srv/x/backend.env' }, fs), []);
  assert.match(composeEnvIssues({ LENS_EDGE: 'public', REDIS_PASSWORD: 'x'.repeat(32), LENS_BACKEND_ENV_FILE: '/srv/x/b.env' }, fs).join(), /LENS_EDGE/);
});

test('host-proxy edge: public domain, HTTPS auth URL on that domain and one trusted proxy hop', () => {
  const config = prodCompose();
  delete config.services.caddy;
  config.services.backend.ports = [{ host_ip: '127.0.0.1', published: '3100', target: 3000 }];
  assert.deepEqual(composeIssues(config, { edge: 'host-proxy' }), []);
  const env = { JWT_ACCESS_SECRET: 's'.repeat(32), PUBLIC_AUTH_URL: 'https://api.lens.vn/v1/auth/action', TRUST_PROXY_HOPS: '1' };
  assert.deepEqual(backendEnvIssues(env, undefined, { edge: 'host-proxy' }), []);
  assert.match(backendEnvIssues({ ...env, TRUST_PROXY_HOPS: undefined }, undefined, { edge: 'host-proxy' }).join(), /TRUST_PROXY_HOPS=1/);
  assert.match(backendEnvIssues({ ...env, PUBLIC_AUTH_URL: undefined }, undefined, { edge: 'host-proxy' }).join(), /PUBLIC_AUTH_URL/);
  assert.match(backendEnvIssues({ ...env, TRUST_PROXY_HOPS: '1' }, undefined, { edge: 'tunnel' }).join(), /chỉ đặt khi có reverse proxy/);
  const fs = { exists: () => true, mode: () => 0o600 };
  assert.match(composeEnvIssues({ LENS_EDGE: 'host-proxy', REDIS_PASSWORD: 'x'.repeat(32), LENS_BACKEND_ENV_FILE: '/srv/x/b.env' }, fs).join(), /LENS_DOMAIN/);
  assert.deepEqual(publicUrlIssues(env, { LENS_EDGE: 'host-proxy', LENS_DOMAIN: 'api.lens.vn' }), []);
  assert.deepEqual(composeEnvIssues({ LENS_EDGE: 'host-proxy', LENS_DOMAIN: 'api.lens.vn', LENS_ACME_EMAIL: 'unused@host-proxy.invalid', REDIS_PASSWORD: 'x'.repeat(32), LENS_BACKEND_ENV_FILE: '/srv/x/b.env' }, fs), []);
  assert.match(publicUrlIssues(env, { LENS_EDGE: 'host-proxy', LENS_DOMAIN: 'other.lens.vn' }).join(), /LENS_DOMAIN/);
});

test('compose placeholders are required in every edge mode', () => {
  const fs = { exists: () => true, mode: () => 0o600 };
  assert.match(composeEnvIssues({ LENS_EDGE: 'host-proxy', LENS_DOMAIN: 'api.lens.vn', REDIS_PASSWORD: 'x'.repeat(32), LENS_BACKEND_ENV_FILE: '/srv/x/b.env' }, fs).join(), /Thiếu LENS_ACME_EMAIL/);
});

test('admin web needs its exact HTTPS origin in WEB_ORIGINS and is refused in tunnel mode', () => {
  assert.deepEqual(adminUiIssues({}, { LENS_EDGE: 'tunnel' }), []);
  assert.deepEqual(adminUiIssues({ LENS_ADMIN_UI: 'true', WEB_ORIGINS: 'https://api.lens.vn' }, { LENS_EDGE: 'host-proxy', LENS_DOMAIN: 'api.lens.vn' }), []);
  assert.match(adminUiIssues({ LENS_ADMIN_UI: 'true', WEB_ORIGINS: 'https://other.lens.vn' }, { LENS_EDGE: 'caddy', LENS_DOMAIN: 'api.lens.vn' }).join(), /WEB_ORIGINS/);
  assert.match(adminUiIssues({ LENS_ADMIN_UI: 'true' }, { LENS_EDGE: 'tunnel', LENS_DOMAIN: 'tunnel.invalid' }).join(), /tunnel/);
});


test('production and candidate retain credentials without an APK-directory dependency', () => {
  for (const file of ['compose.prod.yaml', 'compose.candidate.yaml']) {
    const overlay = readFileSync(new URL(`../../../deploy/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(overlay, /LENS_ANDROID_RELEASE_DIR|\/srv\/lens-downloads|\/opt\/githot-lens\/downloads/);
    // The update notice may read the download folder, but a host without one must still deploy.
    for (const [, use] of overlay.matchAll(/\$\{LENS_DOWNLOAD_DIR([^}]*)\}/g)) assert.equal(use, ':-./deploy/site');
    assert.match(overlay, /CODEX_AUTH_DIR/);
    assert.match(overlay, /FIREBASE_CREDENTIALS_DIR/);
  }
});
