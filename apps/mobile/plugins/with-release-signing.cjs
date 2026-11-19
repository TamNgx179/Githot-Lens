const { withAppBuildGradle } = require('expo/config-plugins');
const LINE = "apply from: new File(rootProject.projectDir, '../plugins/release-signing.gradle')";
/** Keep signing policy across prebuild; do not copy credentials into generated project files. */
function configure(contents) {
  return contents.includes(LINE) ? contents : contents.trimEnd() + '\n\n' + LINE + '\n';
}
module.exports = config => withAppBuildGradle(config, config => {
  if (config.modResults.language !== 'groovy') throw new Error('Lens release signing requires reviewed Groovy app Gradle.');
  config.modResults.contents = configure(config.modResults.contents);
  return config;
});
module.exports.configure = configure;
