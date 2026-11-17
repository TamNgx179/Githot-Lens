import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const script = join(root, 'deploy/ci-deploy.sh');
const SHA = 'a'.repeat(40);
const IMAGE = `ghcr.io/tamngx179/githot-lens-backend:${SHA}`;

/** Fake docker/node record their argv; the script runs exactly as sshd would run the forced command. */
function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'lens-ci-deploy-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const log = join(dir, 'calls.log');
  for (const name of ['docker', 'node']) {
    writeFileSync(join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${log.replace(/\\/g, '/')}"\ncat > /dev/null\n`);
    chmodSync(join(bin, name), 0o755);
  }
  mkdirSync(join(dir, 'lens/app'), { recursive: true });
  const run = (command, input = '') => spawnSync('bash', [script], {
    input, encoding: 'utf8',
    env: { ...process.env, SSH_ORIGINAL_COMMAND: command, LENS_ROOT: join(dir, 'lens').replace(/\\/g, '/'), DOCKER_HOST: 'unix:///fake.sock',
      PATH: `${bin.replace(/\\/g, '/')}:${process.env.PATH}` },
  });
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8') : '');
  return { dir, run, calls, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

function archive() {
  // Minimal tree the script requires, as `git archive` would stream it.
  const src = mkdtempSync(join(tmpdir(), 'lens-ci-src-'));
  mkdirSync(join(src, 'scripts/deploy'), { recursive: true });
  writeFileSync(join(src, 'scripts/deploy/deploy.mjs'), '// stub');
  const tar = spawnSync('tar', ['-c', '-C', src.replace(/\\/g, '/'), '--force-local', '.'], { encoding: 'buffer' });
  rmSync(src, { recursive: true, force: true });
  return tar.stdout;
}

test('repo replaces the code tree atomically and records the commit; deploy runs only at that commit', () => {
  const s = sandbox();
  try {
    assert.equal(s.run(`deploy ${IMAGE}`).status, 65, 'deploy before repo must fail');
    const r = s.run(`repo ${SHA}`, archive());
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(join(s.dir, 'lens/app/repo/.lens-commit'), 'utf8').trim(), SHA);
    const d = s.run(`deploy ${IMAGE}`);
    assert.equal(d.status, 0, d.stderr);
    assert.match(s.calls(), new RegExp(`node scripts/deploy/deploy.mjs --image ${IMAGE.replace(/\./g, '\\.')} --env .*/secrets/backend.docker.env --compose-env .*/secrets/compose.env`));
    // A second upload keeps exactly one previous tree for manual inspection.
    assert.equal(s.run(`repo ${'b'.repeat(40)}`, archive()).status, 0);
    assert.ok(existsSync(join(s.dir, 'lens/app/repo.previous/.lens-commit')));
    assert.equal(s.run(`deploy ${IMAGE}`).status, 65, 'image sha must match the code tree');
  } finally { s.cleanup(); }
});

test('repo accepts valid archives with trailing padding without a SIGPIPE failure', () => {
  const s = sandbox();
  try {
    const padded = Buffer.concat([archive(), Buffer.alloc(1024 * 1024)]);
    const result = s.run(`repo ${SHA}`, padded);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(join(s.dir, 'lens/app/repo/.lens-commit'), 'utf8').trim(), SHA);
  } finally { s.cleanup(); }
});

test('rejects anything outside the narrow verbs', () => {
  const s = sandbox();
  try {
    const rejected = [
      '', 'bash', 'sh -c id', `repo ${SHA} extra`, 'repo ../../etc', 'repo main',
      `deploy ghcr.io/someone-else/githot-lens-backend:${SHA}`, 'deploy ghcr.io/tamngx179/githot-lens-backend:latest',
      `deploy ${IMAGE};id`, 'login bad;actor', 'login $(id)',
      'rollback latest', `rollback ghcr.io/someone-else/githot-lens-backend:${SHA}`, `rollback ${IMAGE};id`, 'rollback --to x', 'releases extra',
    ];
    for (const command of rejected) assert.notEqual(s.run(command).status, 0, command);
    assert.equal(s.calls(), '', 'no docker/node call for rejected commands');
    assert.equal(s.run('repo ' + SHA, 'not a tarball').status === 0, false);
    assert.ok(!existsSync(join(s.dir, 'lens/app/repo')), 'failed upload leaves no code tree');
  } finally { s.cleanup(); }
});

test('login reads the token from stdin only; logout never fails the pipeline', () => {
  const s = sandbox();
  try {
    assert.equal(s.run('login github-actions[bot]', 'synthetic-token').status, 0);
    assert.match(s.calls(), /docker login ghcr\.io -u github-actions\[bot\] --password-stdin/);
    assert.doesNotMatch(s.calls(), /synthetic-token/);
    assert.equal(s.run('logout').status, 0);
  } finally { s.cleanup(); }
});

test('rollback and releases only pass a validated image of this repository to the deploy script', () => {
  const s = sandbox();
  try {
    assert.equal(s.run('rollback').status, 65, 'needs a code tree');
    assert.equal(s.run(`repo ${SHA}`, archive()).status, 0);
    assert.equal(s.run('rollback').status, 0);
    assert.equal(s.run(`rollback ${IMAGE}`).status, 0);
    assert.equal(s.run('releases').status, 0);
    const calls = s.calls().split('\n').filter((l) => l.startsWith('node '));
    assert.match(calls[0], /^node scripts\/deploy\/deploy\.mjs --rollback --env .*\/secrets\/backend\.docker\.env --compose-env .*\/secrets\/compose\.env$/);
    assert.ok(calls[1].includes(`--rollback --to ${IMAGE} --env `));
    assert.match(calls[2], /^node scripts\/deploy\/deploy\.mjs --releases --compose-env .*\/secrets\/compose\.env$/);
  } finally { s.cleanup(); }
});
