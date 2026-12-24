import { Controller, Get, Header } from '@nestjs/common';
import { readlink } from 'node:fs/promises';
import { join } from 'node:path';

export interface AppRelease { versionName: string; versionCode: number; /** Installed versions below this one must update. */ minVersionCode: number }

/** CD points latest.apk at the published file, so its name is the version people can download right now. */
export async function publishedRelease(directory = process.env.ANDROID_DOWNLOAD_DIR, minimum = process.env.ANDROID_MIN_VERSION_CODE, target: (path: string) => Promise<string> = readlink): Promise<AppRelease | null> {
  if (!directory) return null;
  const name = await target(join(directory, 'latest.apk')).catch(() => '');
  const found = /^Githot-Lens-(\d{1,4}\.\d{1,4}\.\d{1,4})-code([1-9]\d{0,8})\.apk$/.exec(name);
  if (!found) return null;
  const versionCode = Number(found[2]), min = /^[1-9]\d{0,8}$/.test(minimum ?? '') ? Number(minimum) : 0;
  // Never ask for a version that cannot be downloaded yet.
  return { versionName: found[1], versionCode, minVersionCode: Math.min(min, versionCode) };
}

/** Public: people must learn about an update before signing in. */
@Controller('app-release')
export class AppReleaseController {
  @Get('android') @Header('Cache-Control', 'no-store') async android() { return { release: await publishedRelease() }; }
}
