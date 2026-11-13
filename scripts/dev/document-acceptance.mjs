import { runBounded } from './bounded-command.mjs';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarize, csv } from './document-benchmark.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const serial = args[0], output = args[1];
if (!serial || !/^[A-Za-z0-9_.:-]+$/.test(serial) || !output || args.length > 2)
  throw new Error('Usage: node scripts/dev/document-acceptance.mjs <existing-adb-serial> <output-directory>');
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT ?? join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk');
const adb = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const out = resolve(output);
await mkdir(out, { recursive: true });
const run = (file, command, timeout = 60_000) => runBounded(file, command, { timeout, cwd: root });
// Existing device only. No AVD downloads, unlock/reset, app data clearing or user-file access.
await run(adb, ['-s', serial, 'get-state']);
const mobile = join(root, 'apps/mobile');
const apk = join(mobile, 'modules/documents/android/build/outputs/apk/androidTest/debug/documents-debug-androidTest.apk');
await stat(apk); // Build explicitly before running; never silently use an APK from elsewhere.
const hash = createHash('sha256');
for await (const chunk of createReadStream(apk)) hash.update(chunk);
const buildId = hash.digest('hex');
try { await run(adb, ['-s', serial, 'install', '-r', '-t', apk], 120_000); }
catch (error) {
  await writeFile(join(out, 'incomplete.json'), JSON.stringify({ complete: false, reason: 'Test APK installation failed' })+'\n');
  throw error;
}
let raw;
try {
  raw = await run(adb, ['-s', serial, 'shell', 'am', 'instrument', '-w', '-r', '-e', 'benchmark', 'true',
    '-e', 'buildId', buildId,
    'com.githotlens.documents.test/com.githotlens.documents.DocumentSmokeInstrumentation'], 240_000);
} catch (error) {
  // Only our instrumentation package, never clear/force-stop the user application or delete arbitrary cache.
  await run(adb, ['-s', serial, 'shell', 'am', 'force-stop', 'com.githotlens.documents.test']).catch(() => undefined);
  await writeFile(join(out, 'incomplete.json'), JSON.stringify({ complete: false, reason: 'Instrumentation failed or timed out' })+'\n');
  throw error;
}
await writeFile(join(out, 'instrumentation.txt'), raw);
const marker = raw.split(/\r?\n/).find(line=>line.startsWith('INSTRUMENTATION_RESULT: lensReport='));
if (!marker) throw new Error('No native acceptance report; see instrumentation.txt');
const report = JSON.parse(marker.slice(marker.indexOf('=')+1));
const summary = summarize(report);
await writeFile(join(out, 'report.json'), JSON.stringify({ report, summary }, null, 2)+'\n');
await writeFile(join(out, 'summary.csv'), csv(summary));
console.log(JSON.stringify(summary, null, 2));
if (!summary.complete || !/^INSTRUMENTATION_CODE: -1$/m.test(raw)) process.exitCode = 1;
