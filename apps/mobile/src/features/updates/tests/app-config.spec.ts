import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ANDROID_BUILD } from '../release-info';

const mobileRoot = join(__dirname, '../../../..');

// Native builds read app.config.ts through Expo's own loader in a plain Node process,
// not through Jest/Metro. Load it the same way so an unresolvable import fails here.
function loadExpoConfig(channel?: string, projectRoot = mobileRoot) {
  const script = "const { getConfig } = require('expo/config');" +
    "const { exp } = getConfig(process.argv[1], { skipSDKVersionRequirement: true, isPublicConfig: true, skipPlugins: process.argv[1] !== process.cwd() });" +
    "process.stdout.write(JSON.stringify({ version: exp.version, android: exp.android, extra: exp.extra }));";
  const env: Record<string, string | undefined> = { ...process.env, EXPO_NO_DOTENV: '1' };
  delete env.EXPO_PUBLIC_RELEASE_CHANNEL;
  if (channel) env.EXPO_PUBLIC_RELEASE_CHANNEL = channel;
  return JSON.parse(execFileSync(process.execPath, ['-e', script, projectRoot], { cwd: mobileRoot, env: env as NodeJS.ProcessEnv, encoding: 'utf8' }));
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

  it('loads release identity from a clean checkout without generated Android files', () => {
    const cleanRoot = mkdtempSync(join(tmpdir(), 'lens-expo-config-'));
    try {
      mkdirSync(join(cleanRoot, 'src/features/updates'), { recursive: true });
      writeFileSync(join(cleanRoot, 'package.json'), JSON.stringify({ name: 'lens-config-test', version: '1.0.0' }));
      writeFileSync(join(cleanRoot, 'app.config.ts'), readFileSync(join(mobileRoot, 'app.config.ts')));
      writeFileSync(join(cleanRoot, 'src/features/updates/android-build.json'),
        readFileSync(join(mobileRoot, 'src/features/updates/android-build.json')));
      // This fixture tests config evaluation; plugin behavior has its own release-policy tests.
      const config = loadExpoConfig(undefined, cleanRoot);
      expect(config.version).toBe(ANDROID_BUILD.versionName);
      expect(config.android.package).toBe(ANDROID_BUILD.packageName);
      expect(config.android.versionCode).toBe(ANDROID_BUILD.versionCode);
    } finally { rmSync(cleanRoot, { recursive: true, force: true }); }
  }, 60000);
});
