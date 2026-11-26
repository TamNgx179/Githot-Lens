import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';
const assets = new URL('../../../apps/mobile/assets/branding/', import.meta.url);

test('launcher assets are square and foreground fits inside Android adaptive safe area', async () => {
  for (const name of ['icon.png', 'adaptive-foreground.png', 'adaptive-monochrome.png']) {
    const data = await sharp(fileURLToPath(new URL(name, assets))).metadata();
    assert.equal(data.width, 1024); assert.equal(data.height, 1024);
  }
  const foreground = sharp(fileURLToPath(new URL('adaptive-foreground.png', assets)));
  const { info } = await foreground.clone().trim().toBuffer({ resolveWithObject: true });
  assert.ok(info.width <= 540 && info.height <= 540, 'mascot must stay within mask-safe bounds');
  assert.equal((await foreground.metadata()).hasAlpha, true);
  const { data } = await foreground.raw().toBuffer({ resolveWithObject: true });
  for (let y = 0; y < 1024; y++) for (let x = 0; x < 1024; x++) {
    if (data[(y * 1024 + x) * 4 + 3] > 32) {
      assert.ok(Math.hypot(x - 511.5, y - 511.5) <= 1024 * 33 / 108,
        'visible artwork must fit the guaranteed circular safe zone');
    }
  }
});

test('themed icon uses a single white silhouette with alpha, legacy icon is opaque', async () => {
  const path = name => fileURLToPath(new URL(name, assets));
  const { data, info } = await sharp(path('adaptive-monochrome.png')).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 4);
  let opaque = 0, transparent = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3]) { opaque++; assert.equal(data[i], 255); assert.equal(data[i+1],255); assert.equal(data[i+2],255); }
    else transparent++;
  }
  assert.ok(opaque > 10000 && transparent > opaque);
  assert.equal((await sharp(path('icon.png')).metadata()).hasAlpha, false);
});
