import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { configure } = require('../../../apps/mobile/plugins/with-release-signing.cjs');
test('prebuild retains debug development config and applies release policy once', () => {
  const original = 'android { buildTypes { debug { signingConfig signingConfigs.debug } } }\n';
  const once = configure(original);
  assert(once.startsWith(original));
  assert(once.includes("../plugins/release-signing.gradle"));
  assert.equal(configure(once), once);
});
