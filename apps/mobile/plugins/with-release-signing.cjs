const { withAppBuildGradle, withAndroidManifest, withDangerousMod, AndroidConfig } = require('expo/config-plugins');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const LINE = "apply from: new File(rootProject.projectDir, '../plugins/release-signing.gradle')";
/** Keep signing policy across prebuild; do not copy credentials into generated project files. */
function configure(contents) {
  return contents.includes(LINE) ? contents : contents.trimEnd() + '\n\n' + LINE + '\n';
}
const RELEASE_MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools">
  <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" tools:node="remove" />
  <uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" tools:node="remove" />
  <uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" tools:node="remove" />
  <application android:allowBackup="false" android:fullBackupContent="false" android:dataExtractionRules="@xml/lens_data_extraction_rules" tools:replace="android:allowBackup,android:fullBackupContent,android:dataExtractionRules" />
</manifest>
`;
// allowBackup alone does not disable device-to-device transfer on every Android 12+ device.
const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref'];
const excludes = DOMAINS.map(domain => `    <exclude domain="${domain}" path="." />`).join('\n');
const EXTRACTION_RULES = `<data-extraction-rules>
  <cloud-backup>
${excludes}
  </cloud-backup>
  <device-transfer>
${excludes}
  </device-transfer>
</data-extraction-rules>
`;
function configureManifest(manifest, slug) {
  // The ordinary app scheme still opens the debug launcher; don't ship its extra exp+ alias.
  for (const app of manifest.manifest.application ?? []) {
    for (const activity of app.activity ?? []) {
      for (const filter of activity['intent-filter'] ?? []) {
        if (filter.data) filter.data = filter.data.filter(data => data.$?.['android:scheme'] !== `exp+${slug}`);
      }
      activity['intent-filter'] = (activity['intent-filter'] ?? []).filter(filter => !filter.data || filter.data.length > 0);
    }
  }
  return manifest;
}
async function writeReleasePolicy(platformProjectRoot) {
  const src = join(platformProjectRoot, 'app', 'src', 'release');
  await mkdir(join(src, 'res', 'xml'), { recursive: true });
  // Merge only the policy attributes, preserving pre-existing custom release components.
  const manifestPath = join(src, 'AndroidManifest.xml');
  let manifest;
  try {
    manifest = await require('expo/config-plugins').XML.parseXMLAsync(await readFile(manifestPath, 'utf8'));
    if (!manifest?.manifest) throw new Error('Lens release manifest is invalid; preserving it for review.');
  }
  catch (error) { if (error.code !== 'ENOENT') throw error; manifest = { manifest: {} }; }
  const policy = await require('expo/config-plugins').XML.parseXMLAsync(RELEASE_MANIFEST);
  manifest.manifest.$ = { ...manifest.manifest.$, ...policy.manifest.$ };
  const blocked = new Set(policy.manifest['uses-permission'].map(item => item.$['android:name']));
  manifest.manifest['uses-permission'] = [
    ...(manifest.manifest['uses-permission'] ?? []).filter(item => !blocked.has(item.$?.['android:name'])),
    ...policy.manifest['uses-permission'],
  ];
  const apps = manifest.manifest.application ??= [{}];
  const replacements = new Set([
    ...(apps[0].$?.['tools:replace'] ?? '').split(',').map(value => value.trim()).filter(Boolean),
    ...policy.manifest.application[0].$['tools:replace'].split(','),
  ]);
  apps[0].$ = { ...apps[0].$, ...policy.manifest.application[0].$, 'tools:replace': [...replacements].join(',') };
  await AndroidConfig.Manifest.writeAndroidManifestAsync(manifestPath, manifest);
  await writeFile(join(src, 'res', 'xml', 'lens_data_extraction_rules.xml'), EXTRACTION_RULES);
}
module.exports = config => {
  config = withAndroidManifest(config, mod => {
    mod.modResults = configureManifest(mod.modResults, mod.slug);
    return mod;
  });
  config = withDangerousMod(config, ['android', async mod => {
    await writeReleasePolicy(mod.modRequest.platformProjectRoot);
    return mod;
  }]);
  return withAppBuildGradle(config, config => {
    if (config.modResults.language !== 'groovy') throw new Error('Lens release signing requires reviewed Groovy app Gradle.');
    config.modResults.contents = configure(config.modResults.contents);
    return config;
  });
};
module.exports.configure = configure;
module.exports.configureManifest = configureManifest;
module.exports.writeReleasePolicy = writeReleasePolicy;
