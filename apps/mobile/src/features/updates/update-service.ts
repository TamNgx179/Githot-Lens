import { ANDROID_BUILD, type DistributionChannel } from './release-info';

export interface AndroidUpdate { versionCode: number; versionName: string; apkUrl: string; sizeBytes: number; sha256: string }
export class UpdateError extends Error {}
export const PLAY_UPDATE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_BUILD.packageName}`;

function releaseOrigin(baseUrl: string) {
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new UpdateError('UPDATE_UNAVAILABLE'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new UpdateError('UPDATE_UNAVAILABLE');
  return url.origin;
}

/** Treat the public manifest as untrusted input. Browser/Android own download and install. */
export function parseAndroidUpdate(value: unknown, baseUrl: string, installed: number = ANDROID_BUILD.versionCode): AndroidUpdate | null {
  const origin = releaseOrigin(baseUrl);
  if (!value || typeof value !== 'object') throw new UpdateError('UPDATE_UNAVAILABLE');
  const r = value as Record<string, unknown>;
  if (r.schemaVersion !== 1 || r.packageName !== ANDROID_BUILD.packageName || r.channel !== 'direct' ||
    !Number.isSafeInteger(r.versionCode) || (r.versionCode as number) < 1 || typeof r.versionName !== 'string' || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(r.versionName) ||
    typeof r.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(r.sha256) || typeof r.signingCertSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(r.signingCertSha256) ||
    !Number.isSafeInteger(r.sizeBytes) || (r.sizeBytes as number) < 1 || (r.sizeBytes as number) > 512 * 1024 * 1024 || typeof r.apkUrl !== 'string') throw new UpdateError('UPDATE_UNAVAILABLE');
  let url: URL;
  try { url = new URL(r.apkUrl); } catch { throw new UpdateError('UPDATE_UNAVAILABLE'); }
  if (url.origin !== origin || url.username || url.password || url.search || url.hash ||
    url.pathname !== `/download/apk/${r.versionCode}-${r.sha256}.apk`) throw new UpdateError('UPDATE_UNAVAILABLE');
  return (r.versionCode as number) > installed ? { versionCode: r.versionCode as number, versionName: r.versionName, apkUrl: url.href, sizeBytes: r.sizeBytes as number, sha256: r.sha256 } : null;
}

export async function checkAndroidUpdate(baseUrl: string, fetcher: typeof fetch = fetch, signal?: AbortSignal) {
  const response = await fetcher(`${releaseOrigin(baseUrl)}/download/latest.json`, { credentials: 'omit', signal, headers: { Accept: 'application/json' } });
  if (!response.ok) throw new UpdateError('UPDATE_UNAVAILABLE');
  const text = await response.text();
  if (text.length > 8192) throw new UpdateError('UPDATE_UNAVAILABLE');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new UpdateError('UPDATE_UNAVAILABLE'); }
  return parseAndroidUpdate(value, baseUrl);
}

export async function openAndroidUpdate(channel: DistributionChannel, update: AndroidUpdate | null, baseUrl: string,
  openUrl: (url: string) => Promise<unknown>) {
  if (channel === 'play') { await openUrl(PLAY_UPDATE_URL); return; }
  // Revalidate at action time, including caller-mutated objects.
  if (!update || !Number.isSafeInteger(update.versionCode) || !/^[a-f0-9]{64}$/.test(update.sha256)) throw new UpdateError('UPDATE_UNAVAILABLE');
  const origin = releaseOrigin(baseUrl), url = new URL(update.apkUrl);
  if (url.origin !== origin || url.username || url.password || url.search || url.hash ||
    url.pathname !== `/download/apk/${update.versionCode}-${update.sha256}.apk` || update.versionCode <= ANDROID_BUILD.versionCode)
    throw new UpdateError('UPDATE_UNAVAILABLE');
  await openUrl(url.href);
}
