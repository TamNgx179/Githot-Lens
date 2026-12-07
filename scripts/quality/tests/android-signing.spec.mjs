import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { configure, configureManifest, writeReleasePolicy } = require('../../../apps/mobile/plugins/with-release-signing.cjs');
const { XML } = require('expo/config-plugins');
test('prebuild retains debug development config and applies release policy once', () => {
  const original = 'android { buildTypes { debug { signingConfig signingConfigs.debug } } }\n';
  const once = configure(original);
  assert(once.startsWith(original));
  assert(once.includes("../plugins/release-signing.gradle"));
  assert.equal(configure(once), once);
});
test('release policy is reproducible and excludes cloud and device-transfer data without touching debug', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lens-release-policy-'));
  try {
    const debugPath = join(root, 'app/src/debug/AndroidManifest.xml');
    await mkdir(join(root, 'app/src/debug'), { recursive: true });
    const debug = '<manifest><uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" /></manifest>';
    await writeFile(debugPath, debug);
    await writeReleasePolicy(root);
    const path = join(root, 'app/src/release/AndroidManifest.xml');
    const once = await readFile(path, 'utf8');
    await writeReleasePolicy(root);
    assert.equal(await readFile(path, 'utf8'), once);
    assert.equal(await readFile(debugPath, 'utf8'), debug);
    const parsed = await XML.parseXMLAsync(once);
    const app = parsed.manifest.application[0].$;
    assert.equal(app['android:allowBackup'], 'false');
    assert.equal(app['android:fullBackupContent'], 'false');
    assert.equal(app['android:dataExtractionRules'], '@xml/lens_data_extraction_rules');
    assert.deepEqual(parsed.manifest['uses-permission'].map(p => [p.$['android:name'], p.$['tools:node']]), [
      ['android.permission.SYSTEM_ALERT_WINDOW', 'remove'], ['android.permission.READ_EXTERNAL_STORAGE', 'remove'], ['android.permission.WRITE_EXTERNAL_STORAGE', 'remove'],
    ]);
    const rules = await XML.parseXMLAsync(await readFile(join(root, 'app/src/release/res/xml/lens_data_extraction_rules.xml'), 'utf8'));
    for (const kind of ['cloud-backup', 'device-transfer']) {
      const excluded = rules['data-extraction-rules'][kind][0].exclude;
      assert.deepEqual(excluded.map(e => e.$.domain).sort(), ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref'].sort());
      assert(excluded.every(e => e.$.path === '.'));
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('custom release components and merger overrides survive regeneration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lens-release-custom-'));
  try {
    await mkdir(join(root, 'app/src/release'), { recursive: true });
    const path = join(root, 'app/src/release/AndroidManifest.xml');
    await writeFile(path, '<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools"><uses-permission android:name="android.permission.READ_CALENDAR"/><application android:label="Custom" tools:replace="android:label"><receiver android:name=".CustomReceiver" android:exported="false"/></application></manifest>');
    await writeReleasePolicy(root);
    const result = (await XML.parseXMLAsync(await readFile(path, 'utf8'))).manifest;
    assert(result['uses-permission'].some(p => p.$['android:name'] === 'android.permission.READ_CALENDAR'));
    assert.equal(result.application[0].receiver[0].$['android:name'], '.CustomReceiver');
    assert.equal(result.application[0].$['android:label'], 'Custom');
    assert(result.application[0].$['tools:replace'].split(',').includes('android:label'));
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('invalid existing manifest is preserved instead of silently replaced', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lens-release-invalid-'));
  try {
    await mkdir(join(root, 'app/src/release'), { recursive: true });
    const path = join(root, 'app/src/release/AndroidManifest.xml');
    await writeFile(path, '<not-a-manifest/>');
    await assert.rejects(writeReleasePolicy(root), /invalid/);
    assert.equal(await readFile(path, 'utf8'), '<not-a-manifest/>');
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('removes only the generated dev scheme and retains app, OAuth and launcher filters', async () => {
  const parsed = await XML.parseXMLAsync('<manifest><application><activity><intent-filter><action android:name="android.intent.action.MAIN"/></intent-filter><intent-filter><data android:scheme="githotlens"/><data android:scheme="exp+githot-lens"/></intent-filter><intent-filter><data android:scheme="oauth-custom"/></intent-filter><intent-filter><data android:scheme="exp+githot-lens"/></intent-filter></activity></application></manifest>');
  configureManifest(parsed, 'githot-lens');
  const filters = parsed.manifest.application[0].activity[0]['intent-filter'];
  assert.equal(filters.length, 3);
  assert.equal(filters[0].action[0].$['android:name'], 'android.intent.action.MAIN');
  assert.deepEqual(filters.flatMap(f => (f.data ?? []).map(d => d.$['android:scheme'])), ['githotlens', 'oauth-custom']);
  const once = JSON.stringify(parsed);
  assert.equal(JSON.stringify(configureManifest(parsed, 'githot-lens')), once);
});
