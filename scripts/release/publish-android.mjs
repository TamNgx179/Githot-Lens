/** Prepare a dedicated public directory from a verified, already signed APK. Never reads signing keys.
 * node scripts/release/publish-android.mjs --apk <signed.apk> --directory <public-dir> --origin https://host --signer-sha256 <public-cert-fingerprint>
 * Publish/copy this directory only after review; AAB and private release files are never copied.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkArtifact } from '../quality/android-artifact-check.mjs';

const pkg = 'com.githotlens.app';
async function checksum(file) { const hash = createHash('sha256'); for await (const chunk of createReadStream(file)) hash.update(chunk); return hash.digest('hex'); }
function originOnly(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('A public HTTPS origin is required.');
  return url.origin;
}
export function verifyApkSigner(apk) {
  const roots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk')].filter(Boolean);
  let jar = process.env.APKSIGNER_JAR;
  for (const root of roots) {
    const builds = join(root, 'build-tools'); if (!existsSync(builds)) continue;
    for (const version of readdirSync(builds).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
      const candidate = join(builds, version, 'lib', 'apksigner.jar');
      if (existsSync(candidate)) { jar ??= candidate; break; }
    }
  }
  if (!jar || !existsSync(jar)) throw new Error('Set APKSIGNER_JAR to the official Android SDK apksigner.jar.');
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', process.platform === 'win32' ? 'java.exe' : 'java') : 'java';
  const result = spawnSync(java, ['-jar', jar, 'verify', '--print-certs', apk], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error('APK signature verification failed.');
  const signers = [...result.stdout.matchAll(/Signer #\d+ certificate SHA-256 digest:\s*([a-f0-9]{64})/gi)].map(m => m[1].toLowerCase());
  if (signers.length !== 1) throw new Error('Exactly one reviewed APK signer is required.');
  return signers[0];
}
export async function publishAndroid({ apk, directory, origin, expectedSigningCert, inspect = checkArtifact, verifySigner = verifyApkSigner, now = () => new Date() }) {
  if (!apk || !directory || !/^[a-f0-9]{64}$/i.test(expectedSigningCert || '')) throw new Error('APK, destination directory and public signer fingerprint are required.');
  const base = originOnly(origin), source = resolve(apk), dest = resolve(directory);
  if (!source.toLowerCase().endsWith('.apk') || dirname(source) === dest) throw new Error('Choose an APK outside the public destination.');
  const metadata = await stat(source);
  if (!metadata.isFile() || metadata.size < 1 || metadata.size > 512 * 1024 * 1024) throw new Error('Invalid APK size.');
  await mkdir(dest, { recursive: true });
  const lockPath = join(dest, '.publish.lock'), lock = await open(lockPath, 'wx');
  const temp = join(dest, `.publish-${randomUUID()}.apk`), manifestTemp = join(dest, `.manifest-${randomUUID()}`);
  try {
    await copyFile(source, temp);
    if ((await stat(temp)).size !== metadata.size) throw new Error('APK changed during publication.');
    // Inspect the copied snapshot, so a build overwriting the input cannot swap bytes after verification.
    const report = await inspect(temp), m = report.manifest;
    if (report.issues?.length || !m || m.package !== pkg || m.debuggable !== false || !/^\d+$/.test(String(m.versionCode)) ||
      Number(m.versionCode) < 1 || !Number.isSafeInteger(Number(m.versionCode)) || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(m.versionName) ||
      m.permissions?.includes('android.permission.REQUEST_INSTALL_PACKAGES')) throw new Error('APK failed release/package/version/permission checks.');
    const signer = await verifySigner(temp);
    if (signer !== expectedSigningCert.toLowerCase()) throw new Error('APK signer does not match the reviewed public certificate.');
    let previous;
    try { previous = JSON.parse(await readFile(join(dest, 'latest.json'), 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw new Error('Existing latest.json is invalid; preserve it for review.'); }
    const hash = await checksum(temp), versionCode = Number(m.versionCode);
    if (previous && (previous.packageName !== pkg || previous.signingCertSha256 !== signer || !Number.isSafeInteger(previous.versionCode) || versionCode <= previous.versionCode))
      throw new Error('The update must keep the signer and increase versionCode.');
    const filename = `${versionCode}-${hash}.apk`, final = join(dest, filename);
    const manifest = { schemaVersion: 1, packageName: pkg, channel: 'direct', versionCode, versionName: m.versionName,
      apkUrl: `${base}/download/apk/${filename}`, sha256: hash, signingCertSha256: signer, sizeBytes: metadata.size, publishedAt: now().toISOString() };
    await rename(temp, final);
    await writeFile(manifestTemp, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    // The manifest becomes visible only after its exact artifact is ready.
    await rename(manifestTemp, join(dest, 'latest.json'));
    return manifest;
  } finally {
    await unlink(temp).catch(() => {}); await unlink(manifestTemp).catch(() => {});
    await lock.close(); await unlink(lockPath);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), options = {};
  for (let i = 0; i < args.length; i += 2) {
    const key = { '--apk': 'apk', '--directory': 'directory', '--origin': 'origin', '--signer-sha256': 'expectedSigningCert' }[args[i]];
    if (!key || !args[i + 1]) throw new Error('Expected --apk, --directory, --origin and --signer-sha256.');
    options[key] = args[i + 1];
  }
  try { const result = await publishAndroid(options); console.log(JSON.stringify(result, null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
