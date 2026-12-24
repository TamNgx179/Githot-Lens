import 'reflect-metadata';
import { afterEach, describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppReleaseModule } from '../src/features/app-release/app-release.module.js';
import { publishedRelease } from '../src/features/app-release/app-release.controller.js';

describe('published Android version', () => {
  let app: INestApplication | undefined;
  afterEach(async () => { await app?.close(); app = undefined; });
  const read = (target: string, minimum?: string) => publishedRelease('/files', minimum, async () => target);

  it('reads the version from the file the download link serves', async () => {
    expect(await read('Githot-Lens-0.1.7-code8.apk')).toEqual({ versionName: '0.1.7', versionCode: 8, minVersionCode: 0 });
    expect(await read('Githot-Lens-0.1.7-code8.apk', '6')).toEqual({ versionName: '0.1.7', versionCode: 8, minVersionCode: 6 });
  });
  it('never requires a version that cannot be downloaded, and ignores a bad minimum', async () => {
    expect((await read('Githot-Lens-0.1.7-code8.apk', '99'))?.minVersionCode).toBe(8);
    for (const bad of ['', '-1', '0', 'x', '1e9']) expect((await read('Githot-Lens-0.1.7-code8.apk', bad))?.minVersionCode).toBe(0);
  });
  it('says nothing without a folder, a link or a recognised name', async () => {
    expect(await publishedRelease(undefined)).toBeNull();
    expect(await publishedRelease('/files', undefined, async () => { throw new Error('ENOENT'); })).toBeNull();
    for (const name of ['', 'latest.apk', '../Githot-Lens-0.1.7-code8.apk', 'Githot-Lens-0.1.7-code0.apk', 'Githot-Lens-0.1.7-code8.apk.tmp']) expect(await read(name)).toBeNull();
  });
  it('is public and not cached', async () => {
    const module = await Test.createTestingModule({ imports: [AppReleaseModule] }).compile();
    app = module.createNestApplication({ logger: false }); await app.init();
    const response = await request(app.getHttpServer()).get('/app-release/android').expect(200);
    expect(response.body).toEqual({ release: null }); expect(response.headers['cache-control']).toBe('no-store');
  });
});
