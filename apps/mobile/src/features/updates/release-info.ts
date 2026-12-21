/** Public build identity. Shared by Expo configuration and release validation. */
// Identity lives in JSON so app.config.ts can read it in plain Node during native builds.
import build from './android-build.json';

export const ANDROID_BUILD: Readonly<{ packageName: string; versionName: string; versionCode: number }> = Object.freeze({ ...build });
