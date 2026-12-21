import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, stat, realpath } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';

export const ANDROID_PACKAGE = 'com.githotlens.app';
export interface AndroidRelease {
  schemaVersion: 1;
  packageName: typeof ANDROID_PACKAGE;
  channel: 'direct';
  versionCode: number;
  versionName: string;
  apkUrl: string;
  sha256: string;
  signingCertSha256: string;
  sizeBytes: number;
  publishedAt: string;
}
const digest = /^[a-f0-9]{64}$/;
export function validateRelease(value: unknown): AndroidRelease {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('RELEASE_INVALID');
  const r = value as AndroidRelease;
  if (r.schemaVersion !== 1 || r.packageName !== ANDROID_PACKAGE || r.channel !== 'direct' ||
    !Number.isSafeInteger(r.versionCode) || r.versionCode < 1 || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(r.versionName) ||
    !digest.test(r.sha256) || !digest.test(r.signingCertSha256) || !Number.isSafeInteger(r.sizeBytes) || r.sizeBytes < 1 || r.sizeBytes > 512 * 1024 * 1024 ||
    typeof r.publishedAt !== 'string' || !Number.isFinite(Date.parse(r.publishedAt))) throw new Error('RELEASE_INVALID');
  let url: URL;
  try { url = new URL(r.apkUrl); } catch { throw new Error('RELEASE_INVALID'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
    url.pathname !== `/download/apk/${r.versionCode}-${r.sha256}.apk`) throw new Error('RELEASE_INVALID');
  return { schemaVersion: 1, packageName: ANDROID_PACKAGE, channel: 'direct', versionCode: r.versionCode, versionName: r.versionName,
    apkUrl: url.href, sha256: r.sha256, signingCertSha256: r.signingCertSha256, sizeBytes: r.sizeBytes, publishedAt: r.publishedAt };
}

/** Dedicated read-only distribution directory; no path comes from a request. */
export class AppUpdatesService {
  private verified: { identity: string; release: AndroidRelease; file: string } | null = null;
  constructor(private readonly directory: string) {}
  async latest() {
    const dir = resolve(this.directory);
    const manifestFile = join(dir, 'latest.json');
    const metadata = await stat(manifestFile);
    if (!metadata.isFile() || metadata.size > 8192) throw new Error('RELEASE_INVALID');
    const release = validateRelease(JSON.parse(await readFile(manifestFile, 'utf8')));
    const file = join(dir, `${release.versionCode}-${release.sha256}.apk`);
    const resolved = await realpath(file);
    if (dirname(resolved) !== await realpath(dir)) throw new Error('RELEASE_INVALID');
    const artifact = await stat(resolved);
    if (!artifact.isFile() || artifact.size !== release.sizeBytes) throw new Error('RELEASE_INVALID');
    const identity = `${metadata.mtimeMs}:${metadata.size}:${artifact.mtimeMs}:${artifact.ctimeMs}:${artifact.size}:${release.sha256}`;
    if (this.verified?.identity !== identity) {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(resolved)) hash.update(chunk);
      if (hash.digest('hex') !== release.sha256) throw new Error('RELEASE_INVALID');
      this.verified = { identity, release, file: resolved };
    }
    return { release, file: resolved };
  }
}
