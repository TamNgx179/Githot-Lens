import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { AppUpdatesModule } from '../src/features/app-updates/app-updates.module.js';
import { mountAppUpdates } from '../src/features/app-updates/app-updates.controller.js';

describe('Android public release distribution', () => {
  let dir: string;
  const bytes = Buffer.from('synthetic APK fixture; not a signed Android build');
  const hash = createHash('sha256').update(bytes).digest('hex');
  const path = `/download/apk/5-${hash}.apk`;
  const manifest = () => ({ schemaVersion: 1, packageName: 'com.githotlens.app', channel: 'direct', versionCode: 5, versionName: '0.1.4',
    apkUrl: `https://example.invalid${path}`, sha256: hash, signingCertSha256: 'a'.repeat(64), sizeBytes: bytes.length, publishedAt: '2026-12-21T00:00:00.000Z' });
  const write = (fields = {}) => { writeFileSync(join(dir, `5-${hash}.apk`), bytes); writeFileSync(join(dir, 'latest.json'), JSON.stringify({ ...manifest(), ...fields })); };
  const app = () => { const app = express(); mountAppUpdates(app, dir); return app; };
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'lens-download-')); });
  afterEach(() => rmSync(dir, { force: true, recursive: true }));
  it('serves a simple page, no-store manifest and exact immutable APK with HEAD and range support', async () => {
    write(); const server = app();
    const page = await request(server).get('/download').expect(200);
    expect(page.text).toContain(path); expect(page.text).toContain('không cần gỡ');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    const latest = await request(server).get('/download/latest.json').expect(200);
    expect(latest.body).toEqual(manifest()); expect(latest.headers['cache-control']).toBe('no-store');
    const apk = await request(server).get(path).expect(200);
    expect(apk.headers['cache-control']).toContain('immutable'); expect(apk.headers['content-type']).toContain('android.package-archive');
    expect(apk.text).toBe(bytes.toString());
    const head = await request(server).head(path).expect(200);
    expect(head.headers['content-length']).toBe(String(bytes.length)); expect(head.text).toBeUndefined();
    await request(server).get(path).set('Range', 'bytes=0-3').expect(206);
  });
  it('does not expose directories, AAB, arbitrary files, write endpoints or obsolete artifacts', async () => {
    write(); writeFileSync(join(dir, 'private.txt'), 'never-public'); const server = app();
    for (const uri of ['/download/private.txt', '/download/app.aab', '/download/.env', '/download/apk', '/download/apk/../latest.json', `/download/apk/4-${hash}.apk`, '/download/%2e%2e/private.txt'])
      expect((await request(server).get(uri)).status).not.toBe(200);
    await request(server).post('/download/latest.json').send({}).expect(405);
  });
  it.each([{ packageName: 'com.other.app' }, { apkUrl: 'http://example.invalid/evil.apk' }, { versionCode: 0 }, { sha256: 'broken' }, { sizeBytes: 0 }])('refuses an invalid manifest %j', async fields => {
    write(fields); await request(app()).get('/download/latest.json').expect(503);
  });
  it('does not advertise missing, truncated or altered artifacts', async () => {
    write(); writeFileSync(join(dir, `5-${hash}.apk`), Buffer.alloc(bytes.length, 1));
    const server = app(); await request(server).get('/download/latest.json').expect(503);
    expect((await request(server).get('/download').expect(200)).text).not.toContain('Tải APK');
  });
  it('never follows a release symlink outside the dedicated directory', async () => {
    write(); const outside = join(tmpdir(), `lens-outside-${Date.now()}.apk`); writeFileSync(outside, bytes);
    try {
      rmSync(join(dir, `5-${hash}.apk`));
      try { symlinkSync(outside, join(dir, `5-${hash}.apk`)); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'EPERM') return; throw e; }
      await request(app()).get('/download/latest.json').expect(503);
    } finally { rmSync(outside, { force: true }); }
  });
  it('mounts at /download in a real Nest application despite the v1 API prefix', async () => {
    const previous = process.env.LENS_ANDROID_RELEASE_DIR; process.env.LENS_ANDROID_RELEASE_DIR = dir;
    const module = await Test.createTestingModule({ imports: [AppUpdatesModule] }).compile(); const nest = module.createNestApplication();
    try { nest.setGlobalPrefix('v1'); await nest.init(); await request(nest.getHttpServer()).get('/download').expect(200); }
    finally { await nest.close(); if (previous === undefined) delete process.env.LENS_ANDROID_RELEASE_DIR; else process.env.LENS_ANDROID_RELEASE_DIR = previous; }
  });
});
