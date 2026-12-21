import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { publishAndroid } from '../publish-android.mjs';

const signer = 'a'.repeat(64);
const report = () => ({ issues: [], manifest: { package: 'com.githotlens.app', versionCode: '5', versionName: '0.1.4', debuggable: false, permissions: [] } });
async function fixture(run) {
  const dir = await mkdtemp(join(tmpdir(), 'lens-release-publish-')), apk = join(dir, 'signed.apk'), directory = join(dir, 'public');
  await writeFile(apk, 'synthetic artifact used only to test publisher ordering and validation');
  try { await run({ apk, directory, origin: 'https://example.invalid', expectedSigningCert: signer, inspect: report, verifySigner: () => signer }); }
  finally { await rm(dir, { force: true, recursive: true }); }
}
test('publishes only an APK then latest.json and rejects downgrade or a changed signer', () => fixture(async options => {
  const release = await publishAndroid(options);
  assert.match(release.apkUrl, /^https:\/\/example.invalid\/download\/apk\/5-[a-f0-9]{64}\.apk$/);
  assert.deepEqual(JSON.parse(await readFile(join(options.directory, 'latest.json'), 'utf8')), release);
  assert.equal((await readdir(options.directory)).length, 2);
  await assert.rejects(publishAndroid(options), /increase versionCode/);
  await assert.rejects(publishAndroid({ ...options, verifySigner: () => 'b'.repeat(64) }), /signer/);
}));
test('rejects invalid APK identity, flags and non-HTTPS origins before advertising it', () => fixture(async options => {
  for (const patch of [{ package: 'other.app' }, { debuggable: true }, { versionCode: 'broken' }, { permissions: ['android.permission.REQUEST_INSTALL_PACKAGES'] }])
    await assert.rejects(publishAndroid({ ...options, inspect: () => ({ ...report(), manifest: { ...report().manifest, ...patch } }) }), /failed/);
  await assert.rejects(publishAndroid({ ...options, origin: 'http://example.invalid' }), /HTTPS/);
  await assert.rejects(publishAndroid({ ...options, origin: 'https://example.invalid/path' }), /HTTPS/);
  await assert.rejects(publishAndroid({ ...options, inspect: () => ({ ...report(), issues: ['alignment failed'] }) }), /failed/);
}));
test('does not replace the previous manifest if signature validation or input inspection fails', () => fixture(async options => {
  await publishAndroid(options); const original = await readFile(join(options.directory, 'latest.json'), 'utf8');
  await assert.rejects(publishAndroid({ ...options, verifySigner: () => { throw new Error('invalid signature'); } }), /signature/);
  assert.equal(await readFile(join(options.directory, 'latest.json'), 'utf8'), original);
}));
