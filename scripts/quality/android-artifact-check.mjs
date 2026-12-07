/**
 * Checks a built Android artifact (APK or AAB) for release gates that source review cannot prove:
 *   - every 64-bit native library (arm64-v8a, x86_64) has ELF PT_LOAD alignment ≥ 16 KB
 *     (Google Play requirement for targetSdk 35+ updates since 1 Nov 2025);
 *   - in an APK, uncompressed .so entries start on a 16 KB boundary (zipalign -P 16), otherwise the
 *     library cannot be mapped directly from the APK on 16 KB-page devices;
 *   - APK requires aapt2 for manifest proof: targetSdk ≥ 35, not debuggable, and the permission list.
 *     An AAB result covers ELF alignment only, not its manifest, signer or release acceptance.
 * No dependency: a minimal ZIP central-directory reader and ELF program-header reader.
 *
 *   node scripts/quality/android-artifact-check.mjs app-release.apk [app-release.aab ...] [--json]
 *
 * Exit 1 when a gate fails. The report never prints file contents, only names/sizes/alignment.
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PAGE_16K = 16384;
export const MIN_TARGET_SDK = 35;
const ABI_64 = new Set(['arm64-v8a', 'x86_64']);

/** Central directory entries of a ZIP buffer: name, method, sizes and the file data offset. */
export function zipEntries(buffer) {
  let eocd = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65557); index--) {
    if (buffer.readUInt32LE(index) === 0x06054b50) { eocd = index; break; }
  }
  if (eocd < 0) throw new Error('Không phải ZIP (thiếu end of central directory)');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = [];
  for (let index = 0; index < count; index++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Central directory hỏng');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20), size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28), extraLength = buffer.readUInt16LE(offset + 30), commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Local header hỏng: ${name}`);
    const dataOffset = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
    entries.push({ name, method, compressedSize, size, dataOffset });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

export function entryData(buffer, entry) {
  const raw = buffer.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateRawSync(raw);
  throw new Error(`Phương thức nén không hỗ trợ (${entry.method}): ${entry.name}`);
}

/** Smallest PT_LOAD p_align of an ELF shared object, plus its class (32/64). */
export function elfLoadAlignment(elf) {
  if (elf.length < 52 || elf.readUInt32BE(0) !== 0x7f454c46) throw new Error('Không phải ELF');
  const is64 = elf[4] === 2, little = elf[5] === 1;
  const u16 = (at) => little ? elf.readUInt16LE(at) : elf.readUInt16BE(at);
  const u32 = (at) => little ? elf.readUInt32LE(at) : elf.readUInt32BE(at);
  const u64 = (at) => Number(little ? elf.readBigUInt64LE(at) : elf.readBigUInt64BE(at));
  const phoff = is64 ? u64(32) : u32(28), phentsize = u16(is64 ? 54 : 42), phnum = u16(is64 ? 56 : 44);
  let min = Infinity, loads = 0;
  for (let index = 0; index < phnum; index++) {
    const at = phoff + index * phentsize;
    if (u32(at) !== 1) continue; // PT_LOAD
    loads++;
    min = Math.min(min, is64 ? u64(at + 48) : u32(at + 28));
  }
  if (!loads) throw new Error('ELF không có PT_LOAD');
  return { bits: is64 ? 64 : 32, align: min };
}

/** lib/<abi>/x.so in an APK, base/lib/<abi>/x.so (or <module>/lib/...) in an AAB. */
export function nativeLibPath(name) {
  const match = /^(?:[^/]+\/)?lib\/([^/]+)\/([^/]+\.so)$/.exec(name);
  return match ? { abi: match[1], file: match[2] } : null;
}

export function checkArchive(buffer, kind) {
  const libs = [], issues = [];
  for (const entry of zipEntries(buffer)) {
    const path = nativeLibPath(entry.name);
    if (!path || (kind === 'apk' && entry.name.split('/').length !== 3)) continue;
    let elf;
    try { elf = elfLoadAlignment(entryData(buffer, entry)); }
    catch (error) { issues.push(`${entry.name}: ${error.message}`); continue; }
    const lib = { ...path, bits: elf.bits, loadAlign: elf.align, compressed: entry.method !== 0, size: entry.size };
    if (kind === 'apk' && entry.method === 0) lib.zipAligned16k = entry.dataOffset % PAGE_16K === 0;
    libs.push(lib);
    if (ABI_64.has(path.abi) && elf.align < PAGE_16K) issues.push(`${entry.name}: PT_LOAD align ${elf.align} < 16 KB`);
    if (ABI_64.has(path.abi) && lib.zipAligned16k === false) issues.push(`${entry.name}: .so không nén nhưng không zipalign 16 KB`);
  }
  return { libs, issues };
}

/** aapt2 `dump badging` facts for an APK; null when aapt2 is not available. */
export function parseBadging(text) {
  const targetSdk = Number(/targetSdkVersion:'(\d+)'/.exec(text)?.[1] ?? NaN);
  const minSdk = Number(/(?:minSdkVersion|sdkVersion):'(\d+)'/.exec(text)?.[1] ?? NaN);
  const versionCode = /versionCode='(\d+)'/.exec(text)?.[1] ?? null, versionName = /versionName='([^']*)'/.exec(text)?.[1] ?? null;
  const pkg = /package: name='([^']+)'/.exec(text)?.[1] ?? null;
  const permissions = [...text.matchAll(/uses-permission: name='([^']+)'/g)].map(match => match[1]).sort();
  return { package: pkg, versionCode, versionName, minSdk, targetSdk, debuggable: /application-debuggable/.test(text), permissions };
}

function findAapt2() {
  if (process.env.AAPT2 && existsSync(process.env.AAPT2)) return process.env.AAPT2;
  for (const sdk of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT].filter(Boolean)) {
    const tools = join(sdk, 'build-tools');
    if (!existsSync(tools)) continue;
    for (const version of readdirSync(tools).sort().reverse()) {
      for (const name of ['aapt2.exe', 'aapt2']) if (existsSync(join(tools, version, name))) return join(tools, version, name);
    }
  }
  return null;
}

export function checkArtifact(path, { aapt2 = findAapt2() } = {}) {
  const kind = path.toLowerCase().endsWith('.aab') ? 'aab' : 'apk';
  const buffer = readFileSync(path);
  const { libs, issues } = checkArchive(buffer, kind);
  let manifest = null;
  if (kind === 'apk' && !aapt2) issues.push('Thiếu aapt2: chưa kiểm manifest APK');
  if (kind === 'apk' && aapt2) {
    const result = spawnSync(aapt2, ['dump', 'badging', path], { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
    if (result.status === 0) {
      manifest = parseBadging(result.stdout);
      if (!(manifest.targetSdk >= MIN_TARGET_SDK)) issues.push(`targetSdk ${manifest.targetSdk} < ${MIN_TARGET_SDK}`);
      if (manifest.debuggable) issues.push('APK debuggable');
    } else issues.push('aapt2 không đọc được manifest');
  }
  const abis = [...new Set(libs.map(lib => lib.abi))].sort();
  return { file: basename(path), kind, bytes: buffer.length, abis, libCount: libs.length, libs, manifest, issues };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), json = args.includes('--json'), files = args.filter(arg => arg !== '--json');
  if (!files.length) { console.error('Dùng: node scripts/quality/android-artifact-check.mjs <app.apk|app.aab> ... [--json]'); process.exitCode = 2; }
  let failed = false;
  const reports = [];
  for (const file of files) {
    try { reports.push(checkArtifact(file)); } catch (error) { reports.push({ file: basename(file), issues: [error.message] }); }
  }
  for (const report of reports) {
    failed ||= report.issues.length > 0;
    if (json) continue;
    console.log(`\n${report.file} (${report.kind ?? '?'}, ${report.bytes ?? 0} byte)`);
    if (report.manifest) console.log(`  ${report.manifest.package} ${report.manifest.versionName}/${report.manifest.versionCode} minSdk ${report.manifest.minSdk} targetSdk ${report.manifest.targetSdk} debuggable=${report.manifest.debuggable}`);
    if (report.abis) console.log(`  ABI: ${report.abis.join(', ') || '(không có .so)'}; ${report.libCount} thư viện native`);
    const low = (report.libs ?? []).filter(lib => lib.loadAlign < PAGE_16K);
    if (low.length) console.log(`  Thông tin: ${low.length} thư viện 32-bit (${[...new Set(low.map(lib => lib.abi))].join(', ')}) căn ${Math.min(...low.map(lib => lib.loadAlign))} byte — không thuộc yêu cầu 16 KB`);
    console.log(report.issues.length ? report.issues.map(issue => `  FAIL ${issue}`).join('\n') :
      report.manifest ? '  PASS 16 KB (64-bit) và manifest APK' : '  PASS căn chỉnh ELF 16 KB (64-bit); chưa kiểm manifest/chữ ký AAB');
  }
  if (json) console.log(JSON.stringify(reports, null, 2));
  if (failed) process.exitCode = 1;
}
