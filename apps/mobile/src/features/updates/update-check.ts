import { createHttpClient } from '../../shared/api/http-client';
import { ANDROID_BUILD } from './release-info';

/** Fixed here, never taken from the server's answer. A Google Play build must open its Play page instead (docs/store-release.md). */
export const UPDATE_URL = 'https://lens.githot.io.vn/download';
export type AppUpdate = { versionName: string; versionCode: number; required: boolean };

export function parseUpdate(value: unknown, installed: number = ANDROID_BUILD.versionCode): AppUpdate | null {
  const release = (value as { release?: Record<string, unknown> | null } | null)?.release;
  if (!release || typeof release !== 'object') return null;
  const { versionName, versionCode, minVersionCode } = release;
  if (typeof versionName !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(versionName) || !Number.isSafeInteger(versionCode) || (versionCode as number) <= installed) return null;
  return { versionName, versionCode: versionCode as number, required: Number.isSafeInteger(minVersionCode) && installed < (minVersionCode as number) };
}

/** null: up to date. undefined: could not ask. Neither may keep someone out of the app. */
export async function checkUpdate(baseUrl = process.env.EXPO_PUBLIC_API_URL): Promise<AppUpdate | null | undefined> {
  if (!baseUrl) return null;
  try { return parseUpdate(await createHttpClient(baseUrl, (_, code) => new Error(code), 'UPDATE_UNAVAILABLE')('app-release/android', 'GET')); } catch { return undefined; }
}

/** "Later" is kept per version and day, so a newer release is announced right away. */
export const snoozeValue = (update: AppUpdate, now = new Date()) => `${update.versionCode}:${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
