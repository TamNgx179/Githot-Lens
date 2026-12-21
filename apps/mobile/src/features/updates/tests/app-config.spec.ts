import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ANDROID_BUILD } from '../release-info';

const mobileRoot = join(__dirname, '../../../..');

// Native builds read app.config.ts through Expo's own loader in a plain Node process,
// not through Jest/Metro. Load it the same way so an unresolvable import fails here.
function loadExpoConfig(channel?: string) {
  const script = "const { getConfig } = require('expo/config');" +
    "const { exp } = getConfig(process.cwd(), { skipSDKVersionRequirement: true, isPublicConfig: true });" +
    "process.stdout.write(JSON.stringify({ version: exp.version, android: exp.android, extra: exp.extra }));";
  const env: Record<string, string | undefined> = { ...process.env, EXPO_NO_DOTENV: '1' };
  delete env.EXPO_PUBLIC_RELEASE_CHANNEL;
  if (channel) env.EXPO_PUBLIC_RELEASE_CHANNEL = channel;
  return JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: mobileRoot, env: env as NodeJS.ProcessEnv, encoding: 'utf8' }));
}

describe('Android build identity', () => {
  it('Expo config loads outside the bundler and carries the shared release identity', () => {
    const config = loadExpoConfig();
    expect(config.version).toBe(ANDROID_BUILD.versionName);
    expect(config.android.package).toBe(ANDROID_BUILD.packageName);
    expect(config.android.versionCode).toBe(ANDROID_BUILD.versionCode);
    expect(config.extra.releaseChannel).toBe('play');
  }, 60000);

  it('only an explicit direct channel enables the direct updater', () => {
    expect(loadExpoConfig('direct').extra.releaseChannel).toBe('direct');
    expect(loadExpoConfig('sideload').extra.releaseChannel).toBe('play');
  }, 60000);

  it('the committed native project ships the same version', () => {
    const gradle = readFileSync(join(mobileRoot, 'android/app/build.gradle'), 'utf8');
    expect(gradle).toMatch(new RegExp(`versionCode ${ANDROID_BUILD.versionCode}\\b`));
    expect(gradle).toContain(`versionName "${ANDROID_BUILD.versionName}"`);
    expect(gradle).toContain(`applicationId '${ANDROID_BUILD.packageName}'`);
  });
});
