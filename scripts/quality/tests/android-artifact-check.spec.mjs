import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkArtifact, checkArchive, elfLoadAlignment, nativeLibPath, parseBadging, zipEntries, PAGE_16K } from '../android-artifact-check.mjs';

/** Minimal little-endian ELF with the given PT_LOAD alignments (one non-LOAD header too). */
function elf(bits, aligns) {
  const is64 = bits === 64, ehsize = is64 ? 64 : 52, phentsize = is64 ? 56 : 32, headers = [...aligns, null];
  const buffer = Buffer.alloc(ehsize + phentsize * headers.length);
  buffer.writeUInt32BE(0x7f454c46, 0); buffer[4] = is64 ? 2 : 1; buffer[5] = 1;
  if (is64) { buffer.writeBigUInt64LE(BigInt(ehsize), 32); buffer.writeUInt16LE(phentsize, 54); buffer.writeUInt16LE(headers.length, 56); }
  else { buffer.writeUInt32LE(ehsize, 28); buffer.writeUInt16LE(phentsize, 42); buffer.writeUInt16LE(headers.length, 44); }
  headers.forEach((align, index) => {
    const at = ehsize + index * phentsize;
    buffer.writeUInt32LE(align === null ? 6 : 1, at); // PT_PHDR for the extra header
    if (is64) buffer.writeBigUInt64LE(BigInt(align ?? 8), at + 48); else buffer.writeUInt32LE(align ?? 4, at + 28);
  });
  return buffer;
}

/** ZIP writer with optional padding before an entry, to control data alignment like zipalign does. */
function zip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const { name, data, deflate = false, alignTo = 0 } of files) {
    const body = deflate ? deflateRawSync(data) : data, nameBytes = Buffer.from(name);
    let extra = Buffer.alloc(0);
    if (alignTo) { const start = offset + 30 + nameBytes.length; extra = Buffer.alloc((alignTo - (start % alignTo)) % alignTo); }
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26); local.writeUInt16LE(extra.length, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, extra, body); centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + extra.length + body.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test('reads PT_LOAD alignment of 32- and 64-bit ELF; rejects non-ELF', () => {
  assert.deepEqual(elfLoadAlignment(elf(64, [PAGE_16K, 65536])), { bits: 64, align: PAGE_16K });
  assert.deepEqual(elfLoadAlignment(elf(32, [4096])), { bits: 32, align: 4096 });
  assert.throws(() => elfLoadAlignment(Buffer.from('not an elf at all, padding padding padding padding padding')));
});

test('native library paths for APK and AAB layouts', () => {
  assert.deepEqual(nativeLibPath('lib/arm64-v8a/libreactnative.so'), { abi: 'arm64-v8a', file: 'libreactnative.so' });
  assert.deepEqual(nativeLibPath('base/lib/x86_64/libhermes.so'), { abi: 'x86_64', file: 'libhermes.so' });
  assert.equal(nativeLibPath('assets/lib/arm64-v8a/fake.so.txt'), null);
});

test('16 KB aligned 64-bit libraries pass; 32-bit 4 KB libraries are informational only', () => {
  const apk = zip([
    { name: 'AndroidManifest.xml', data: Buffer.from('x') },
    { name: 'lib/arm64-v8a/libgood.so', data: elf(64, [PAGE_16K]), alignTo: PAGE_16K },
    { name: 'lib/x86_64/libdeflated.so', data: elf(64, [PAGE_16K]), deflate: true },
    { name: 'lib/armeabi-v7a/libold.so', data: elf(32, [4096]), alignTo: 4096 },
  ]);
  assert.equal(zipEntries(apk).length, 4);
  const report = checkArchive(apk, 'apk');
  assert.deepEqual(report.issues, []);
  assert.equal(report.libs.length, 3);
  assert.equal(report.libs.find(lib => lib.file === 'libgood.so').zipAligned16k, true);
});

test('fails a 64-bit library with 4 KB segments and an unaligned uncompressed .so in an APK', () => {
  const apk = zip([
    { name: 'a.txt', data: Buffer.from('shift') },
    { name: 'lib/arm64-v8a/lib4k.so', data: elf(64, [4096]), alignTo: PAGE_16K },
    { name: 'lib/x86_64/libunaligned.so', data: elf(64, [PAGE_16K]), alignTo: 4096 },
  ]);
  const { issues } = checkArchive(apk, 'apk');
  assert.equal(issues.length, 2, issues.join('\n'));
  assert.match(issues[0], /lib4k\.so: PT_LOAD align 4096/);
  assert.match(issues[1], /libunaligned\.so: .*zipalign 16 KB/);
  // In an AAB, Play re-packs the APKs, so only ELF alignment is checked.
  const aab = zip([{ name: 'base/lib/arm64-v8a/lib4k.so', data: elf(64, [4096]) }, { name: 'base/lib/arm64-v8a/libok.so', data: elf(64, [PAGE_16K]) }]);
  assert.deepEqual(checkArchive(aab, 'aab').issues.map(issue => issue.split(':')[0]), ['base/lib/arm64-v8a/lib4k.so']);
});

test('parses aapt2 badging without inventing values', () => {
  const badging = "package: name='com.githotlens.app' versionCode='2' versionName='0.1.1'\nminSdkVersion:'24'\ntargetSdkVersion:'36'\n" +
    "uses-permission: name='android.permission.POST_NOTIFICATIONS'\nuses-permission: name='android.permission.INTERNET'\n";
  assert.deepEqual(parseBadging(badging), { package: 'com.githotlens.app', versionCode: '2', versionName: '0.1.1', minSdk: 24, targetSdk: 36, debuggable: false,
    permissions: ['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS'] });
  assert.equal(parseBadging(badging + 'application-debuggable\n').debuggable, true);
  assert.ok(Number.isNaN(parseBadging('').targetSdk));
});
test('APK cannot pass manifest validation when aapt2 is unavailable; AAB ELF result has no manifest proof', () => {
  const root = mkdtempSync(join(tmpdir(), 'lens-artifact-proof-'));
  try {
    const apk = join(root, 'fixture.apk'), aab = join(root, 'fixture.aab');
    writeFileSync(apk, zip([{ name: 'lib/x86_64/libok.so', data: elf(64, [PAGE_16K]), alignTo: PAGE_16K }]));
    writeFileSync(aab, zip([{ name: 'base/lib/x86_64/libok.so', data: elf(64, [PAGE_16K]) }]));
    const apkReport = checkArtifact(apk, { aapt2: null });
    assert.equal(apkReport.manifest, null);
    assert(apkReport.issues.some(issue => issue.includes('aapt2')));
    const aabReport = checkArtifact(aab, { aapt2: null });
    assert.equal(aabReport.manifest, null);
    assert.deepEqual(aabReport.issues, []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
