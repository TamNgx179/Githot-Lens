import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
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
  mkdirSync(join(dir, 'download'));
  const run = (command, input = '') => spawnSync('bash', [script], {
    input, encoding: 'utf8',
    env: { ...process.env, SSH_ORIGINAL_COMMAND: command, LENS_ROOT: join(dir, 'lens').replace(/\\/g, '/'), DOCKER_HOST: 'unix:///fake.sock',
      LENS_DOWNLOAD_DIR: join(dir, 'download').replace(/\\/g, '/'), LENS_APK_MAX_BYTES: '1000',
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
      'apk', 'apk-current extra', `apk ../x-code7:${'a'.repeat(64)}`, `apk 0.1.6-code7:${'a'.repeat(63)}`, `apk 0.1.6-code07:${'a'.repeat(64)}`, `apk 0.1.6-code7:${'a'.repeat(64)};id`,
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

// Git Bash on Windows copies instead of linking, so the link itself is only checked where the server runs.
test('apk checks the hash, only moves forward and keeps three versions', { skip: process.platform === 'win32' }, () => {
  const s = sandbox(), folder = join(s.dir, 'download');
  const arg = (version, body) => `apk ${version}:${createHash('sha256').update(body).digest('hex')}`;
  const publish = (version, body = version) => s.run(arg(version, body), body), latest = () => readlinkSync(join(folder, 'latest.apk'));
  try {
    writeFileSync(join(folder, 'Githot-Lens-0.1.4-code5.apk'), 'old'); writeFileSync(join(folder, 'notes.txt'), 'keep'); symlinkSync('Githot-Lens-0.1.4-code5.apk', join(folder, 'latest.apk'));
    assert.equal(s.run('apk-current').stdout, 'commit=\napk=Githot-Lens-0.1.4-code5.apk\n');

    assert.equal(s.run(arg('0.1.5-code6', 'signed'), 'changed on the way').status, 65);
    assert.equal(publish('0.1.5-code6', 'x'.repeat(1001)).status, 65, 'too large');
    assert.equal(publish('0.1.4-code5', 'other').status, 65, 'same versionCode, other file');
    assert.equal(publish('0.1.3-code4').status, 65, 'older');
    assert.deepEqual([latest(), ...readdirSync(folder).sort()], ['Githot-Lens-0.1.4-code5.apk', 'Githot-Lens-0.1.4-code5.apk', 'latest.apk', 'notes.txt'], 'a refused upload changes nothing');

    const first = publish('0.1.5-code6'); assert.equal(first.status, 0, first.stderr);
    assert.equal(latest(), 'Githot-Lens-0.1.5-code6.apk'); assert.equal(readFileSync(join(folder, 'latest.apk'), 'utf8'), '0.1.5-code6');
    assert.equal(statSync(join(folder, latest())).mode & 0o777, 0o644, 'the web server must be able to read it');
    assert.equal(publish('0.1.5-code6').status, 0, 'a repeated run is harmless');

    const link = join(folder, 'latest.apk'), rollBack = () => { rmSync(link); symlinkSync('Githot-Lens-0.1.4-code5.apk', link); };
    rollBack(); assert.equal(publish('0.1.5-code6', 'rebuilt').status, 65, 'a published versionCode never gets another file');
    assert.deepEqual([latest(), readFileSync(join(folder, 'Githot-Lens-0.1.5-code6.apk'), 'utf8')], ['Githot-Lens-0.1.4-code5.apk', '0.1.5-code6']);
    assert.equal(publish('0.1.5-code6').status, 0, 'the same file can be linked again'); assert.equal(latest(), 'Githot-Lens-0.1.5-code6.apk');

    for (const version of ['0.1.6-code9', '0.2.0-code10']) assert.equal(publish(version).status, 0);
    assert.deepEqual(readdirSync(folder).sort(), ['Githot-Lens-0.1.5-code6.apk', 'Githot-Lens-0.1.6-code9.apk', 'Githot-Lens-0.2.0-code10.apk', 'latest.apk', 'notes.txt']);
  } finally { s.cleanup(); }
});
