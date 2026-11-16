import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendRelease, composeFiles, deploy, imageIssue, memAvailableMb, megabytes, retainedImages, rollback, rollbackTarget, staleImages, withActiveImage } from '../deploy.mjs';

const NEW = 'ghcr.io/team/githot-lens-backend:new-sha';
const OLD = 'ghcr.io/team/githot-lens-backend:old-sha';

/** Fake docker: `fail` decides which commands fail; records every call with its env override. */
function harness({ fail = () => false, memory = 1024, worker = true, local = true, images = [] } = {}) {
  const calls = [];
  const persisted = [];
  const io = {
    composeEnvPath: 'deploy/.env.prod',
    docker(args, env = {}) {
      const call = { args, env, line: args.filter((a) => !['-f', 'compose.yaml', 'deploy/compose.prod.yaml', 'deploy/compose.candidate.yaml', 'deploy/compose.tunnel.yaml', '--env-file', 'deploy/.env.prod'].includes(a)).join(' ') };
      calls.push(call);
      if (call.line.startsWith('image inspect')) return { status: local ? 0 : 1 };
      if (call.line.includes('ps --status running -q worker')) return { status: 0, stdout: worker ? 'abc\n' : '' };
      if (call.line.startsWith('image ls')) return { status: 0, stdout: images.filter((i) => i.startsWith(`${args.at(-1)}:`)).join('\n') };
      return { status: fail(call) ? 1 : 0, stdout: '' };
    },
    memAvailableMb: () => memory,
    persist: (image, previous, kind) => persisted.push({ image, previous, ...(kind && kind !== 'deploy' ? { kind } : {}) }),
    log: () => {},
  };
  return { io, calls, persisted, lines: () => calls.map((c) => c.line) };
}
const run = (h, image = NEW, env = { LENS_BACKEND_IMAGE: OLD }) => deploy({ image, composeEnv: env, io: h.io });

test('healthy candidate: readiness → candidate removed → backend+worker switched → image persisted', async () => {
  const h = harness();
  assert.deepEqual(await run(h), { outcome: 'switched', active: NEW, previous: OLD });
  const lines = h.lines();
  const up = lines.indexOf('compose --profile candidate up -d --no-deps --wait --wait-timeout 120 backend-candidate');
  const removed = lines.indexOf('compose --profile candidate rm -sfv backend-candidate');
  const switched = lines.indexOf('compose up -d --no-deps --wait --wait-timeout 120 backend worker');
  assert.ok(up >= 0 && up < removed && removed < switched, lines.join('\n'));
  assert.equal(h.calls[switched].env.LENS_BACKEND_IMAGE, NEW);
  assert.equal(h.calls[up].env.LENS_CANDIDATE_IMAGE, NEW);
  assert.deepEqual(h.persisted, [{ image: NEW, previous: OLD }]);
});

test('candidate that never becomes ready leaves the active backend untouched', async () => {
  for (const failing of ['backend-candidate', 'exec -T backend-candidate']) {
    const h = harness({ fail: (c) => c.line.includes(failing) && !c.line.includes(' rm ') });
    assert.deepEqual(await run(h), { outcome: 'candidate_failed', active: OLD });
    assert.ok(h.lines().includes('compose --profile candidate rm -sfv backend-candidate'));
    assert.ok(!h.lines().some((l) => /^compose up .* backend( |$)/.test(l)), 'active must not be recreated');
    assert.deepEqual(h.persisted, []);
  }
});

test('not enough free RAM (VPS ~400 MB) aborts before starting anything', async () => {
  for (const memory of [200, null]) {
    const h = harness({ memory });
    const result = await run(h);
    assert.equal(result.outcome, 'insufficient_memory');
    assert.equal(result.active, OLD);
    assert.ok(!h.lines().some((l) => l.includes(' up ')));
  }
  // 256m candidate + 64 MiB margin fits in ~400 MiB free; a bigger limit does not.
  assert.equal((await run(harness({ memory: 400 }))).outcome, 'switched');
  assert.equal((await run(harness({ memory: 400 }), NEW, { LENS_BACKEND_IMAGE: OLD, LENS_CANDIDATE_MEM: '512m' })).outcome, 'insufficient_memory');
});

test('new version failing after the switch is rolled back to the previous image', async () => {
  const h = harness({ fail: (c) => c.env.LENS_BACKEND_IMAGE === NEW });
  assert.deepEqual(await run(h), { outcome: 'rolled_back', active: OLD });
  const ups = h.calls.filter((c) => c.line.startsWith('compose up'));
  assert.deepEqual(ups.map((c) => c.env.LENS_BACKEND_IMAGE), [NEW, OLD]);
  assert.deepEqual(h.persisted, []);
  const broken = harness({ fail: (c) => Boolean(c.env.LENS_BACKEND_IMAGE) });
  assert.equal((await run(broken)).outcome, 'rollback_failed');
});

test('worker is only recreated when it was running; pull only when image is missing', async () => {
  const h = harness({ worker: false, local: false });
  await run(h);
  assert.ok(h.lines().includes('compose up -d --no-deps --wait --wait-timeout 120 backend'));
  assert.ok(h.lines().includes(`pull ${NEW}`));
  const pullFails = harness({ local: false, fail: (c) => c.line.startsWith('pull') });
  assert.deepEqual(await run(pullFails), { outcome: 'pull_failed', active: OLD });
});

test('image references must be pinned; same image is a no-op', async () => {
  assert.equal(imageIssue(NEW), null);
  assert.equal(imageIssue(`ghcr.io/team/app@sha256:${'a'.repeat(64)}`), null);
  for (const bad of ['', 'ghcr.io/team/app', 'ghcr.io/team/app:latest', 'app:tag; rm -rf /', 'APP:tag']) assert.ok(imageIssue(bad), bad);
  const h = harness();
  assert.equal((await run(h, 'ghcr.io/team/app:latest')).outcome, 'invalid_image');
  assert.deepEqual(await run(h, OLD), { outcome: 'unchanged', active: OLD });
  assert.equal(h.calls.length, 0);
});

test('helpers: meminfo, sizes, env rewrite keeps secrets, release catalog ≤5', () => {
  assert.equal(memAvailableMb('MemTotal: 1000 kB\nMemAvailable:   409600 kB\n'), 400);
  assert.equal(memAvailableMb('garbage'), null);
  assert.equal(megabytes('256m'), 256);
  assert.equal(megabytes('1g'), 1024);
  assert.throws(() => megabytes('lots'));
  const env = 'REDIS_PASSWORD=secret\nLENS_BACKEND_IMAGE=old\nLENS_DOMAIN=a.b\n';
  assert.equal(withActiveImage(env, NEW), `REDIS_PASSWORD=secret\nLENS_BACKEND_IMAGE=${NEW}\nLENS_DOMAIN=a.b\n`);
  assert.equal(withActiveImage('A=1\n', NEW), `A=1\nLENS_BACKEND_IMAGE=${NEW}\n`);
  let releases = [];
  for (let i = 0; i < 7; i++) releases = appendRelease(releases, { image: `i${i}` });
  assert.deepEqual(releases.map((r) => r.image), ['i6', 'i5', 'i4', 'i3', 'i2']);
});

test('LENS_EDGE=tunnel adds the loopback-only overlay to every compose call', async () => {
  assert.ok(!composeFiles({}).includes('deploy/compose.tunnel.yaml'));
  assert.ok(composeFiles({ LENS_EDGE: 'tunnel' }).includes('deploy/compose.tunnel.yaml'));
  const h = harness();
  await run(h, NEW, { LENS_BACKEND_IMAGE: OLD, LENS_EDGE: 'tunnel' });
  const composeCalls = h.calls.filter((c) => c.args[0] === 'compose');
  assert.ok(composeCalls.length > 0 && composeCalls.every((c) => c.args.includes('deploy/compose.tunnel.yaml')));
});

const REPO = 'ghcr.io/team/githot-lens-backend';
const catalog = (...tags) => tags.map((tag, i) => ({ image: `${REPO}:${tag}`, previous: tags[i + 1] ? `${REPO}:${tags[i + 1]}` : null }));
const back = (h, options = {}) => rollback({ composeEnv: { LENS_BACKEND_IMAGE: NEW }, releases: catalog('new-sha', 'old-sha', 'older-sha'), io: h.io, ...options });

test('manual rollback: default target is the release before the active one, no candidate run', async () => {
  const h = harness();
  assert.deepEqual(await back(h), { outcome: 'reverted', active: OLD, previous: NEW });
  assert.ok(!h.lines().some((l) => l.includes('candidate')), 'known-good release needs no candidate');
  const ups = h.calls.filter((c) => c.line.startsWith('compose up'));
  assert.deepEqual(ups.map((c) => [c.line, c.env.LENS_BACKEND_IMAGE]), [['compose up -d --no-deps --wait --wait-timeout 120 backend worker', OLD]]);
  assert.deepEqual(h.persisted, [{ image: OLD, previous: NEW, kind: 'rollback' }]);
});

test('manual rollback only accepts images from the catalog of releases that ran here', async () => {
  const older = `${REPO}:older-sha`;
  assert.equal((await back(harness(), { to: older })).active, older);
  for (const to of [`${REPO}:never-ran`, 'ghcr.io/attacker/app:tag', NEW]) {
    const h = harness();
    assert.deepEqual(await back(h, { to }), { outcome: 'no_target', active: NEW, message: 'Image không nằm trong catalog các bản đã chạy' });
    assert.equal(h.calls.length, 0, 'nothing touched');
  }
  assert.equal((await back(harness(), { to: 'app:latest' })).outcome, 'invalid_image');
  assert.equal((await back(harness(), { releases: [] })).outcome, 'no_target');
  assert.equal((await rollback({ composeEnv: {}, releases: catalog('new-sha', 'old-sha'), io: harness().io })).outcome, 'no_active');
});

test('rollback target that is not ready leaves the active release running and persisted', async () => {
  const h = harness({ fail: (c) => c.env.LENS_BACKEND_IMAGE === OLD });
  assert.deepEqual(await back(h), { outcome: 'revert_failed', active: NEW });
  assert.deepEqual(h.calls.filter((c) => c.line.startsWith('compose up')).map((c) => c.env.LENS_BACKEND_IMAGE), [OLD, NEW]);
  assert.deepEqual(h.persisted, []);
  assert.equal((await back(harness({ fail: (c) => Boolean(c.env.LENS_BACKEND_IMAGE) }))).outcome, 'rollback_failed');
  // A pruned target is pulled again; a failed pull changes nothing.
  const pulled = harness({ local: false });
  assert.equal((await back(pulled)).outcome, 'reverted');
  assert.ok(pulled.lines().includes(`pull ${OLD}`));
  assert.deepEqual(await back(harness({ local: false, fail: (c) => c.line.startsWith('pull') })), { outcome: 'pull_failed', active: NEW });
});

test('retention: at most five release images stay on the host; other repositories are never removed', async () => {
  const tags = ['t6', 't5', 't4', 't3', 't2', 't1', 't0'];
  const images = [NEW, ...tags.map((t) => `${REPO}:${t}`), `${REPO}:<none>`, 'redis:7.4.2-alpine', 'ghcr.io/team/other:t0'];
  const h = harness({ images });
  const releases = catalog('t6', 't5', 't4', 't3', 't2');
  assert.equal((await deploy({ image: NEW, composeEnv: { LENS_BACKEND_IMAGE: `${REPO}:t6` }, releases, io: h.io })).outcome, 'switched');
  const removed = h.lines().filter((l) => l.startsWith('image rm')).map((l) => l.slice('image rm '.length));
  assert.deepEqual(removed.sort(), [`${REPO}:t0`, `${REPO}:t1`, `${REPO}:t2`]);
  assert.deepEqual(retainedImages(NEW, `${REPO}:t6`, releases), [NEW, `${REPO}:t6`, `${REPO}:t5`, `${REPO}:t4`, `${REPO}:t3`]);
  assert.deepEqual(staleImages(['redis:7', 'x/y:1'], [NEW]), []);
  // A failed deploy prunes nothing.
  const failed = harness({ images, fail: (c) => c.env.LENS_BACKEND_IMAGE === NEW });
  await deploy({ image: NEW, composeEnv: { LENS_BACKEND_IMAGE: `${REPO}:t6` }, releases, io: failed.io });
  assert.ok(!failed.lines().some((l) => l.startsWith('image rm')));
});

test('rollback target helper prefers the recorded predecessor, then the newest other catalog image', () => {
  assert.equal(rollbackTarget(catalog('c', 'b', 'a'), `${REPO}:c`), `${REPO}:b`);
  assert.equal(rollbackTarget([{ image: `${REPO}:c`, previous: null }, { image: `${REPO}:a` }], `${REPO}:c`), `${REPO}:a`);
  assert.equal(rollbackTarget(catalog('b', 'a'), `${REPO}:manual`), `${REPO}:b`);
  assert.equal(rollbackTarget([], `${REPO}:c`), null);
});
