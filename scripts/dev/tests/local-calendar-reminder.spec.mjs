import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Android can deliver a LOCAL calendar reminder while Lens has no running JS session', async () => {
  const manifest = await readFile(new URL('../../../apps/mobile/modules/lens-calendar/android/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const receiver = [...manifest.matchAll(/<receiver\b[^>]*>[\s\S]*?<\/receiver>/g)].map(match => match[0])
    .find(xml => xml.includes('android.intent.action.EVENT_REMINDER'));
  assert.ok(receiver, 'No manifest reminder receiver: a saved Calendar Provider alert cannot wake Lens to post its notification');
  assert.match(receiver, /android:exported="true"/, 'Calendar Provider runs outside the Lens process');
  assert.match(receiver, /android:scheme="content"/);
  assert.match(receiver, /android:host="com\.android\.calendar"/);
});
