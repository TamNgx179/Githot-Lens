import { checkAndroidUpdate, parseAndroidUpdate, openAndroidUpdate, PLAY_UPDATE_URL } from '../update-service';

const hash = 'b'.repeat(64), origin = 'https://api.example.invalid';
const release = () => ({ schemaVersion: 1, packageName: 'com.githotlens.app', channel: 'direct', versionName: '0.1.5', versionCode: 6,
  apkUrl: `${origin}/download/apk/6-${hash}.apk`, sha256: hash, signingCertSha256: 'a'.repeat(64), sizeBytes: 1234, publishedAt: '2026-12-21T00:00:00Z' });
describe('Android update manifest and handoff', () => {
  it('offers only a newer matching-package release on the configured HTTPS origin', () => {
    expect(parseAndroidUpdate(release(), origin)).toMatchObject({ versionCode: 6, versionName: '0.1.5' });
    expect(parseAndroidUpdate(release(), origin, 6)).toBeNull(); expect(parseAndroidUpdate(release(), origin, 7)).toBeNull();
    for (const invalid of [{ packageName: 'com.other.app' }, { apkUrl: release().apkUrl.replace('api.example.invalid', 'attacker.invalid') },
      { apkUrl: release().apkUrl.replace('https:', 'http:') }, { apkUrl: release().apkUrl + '?token=x' }, { apkUrl: `${origin}/secret.apk` },
      { sizeBytes: -1 }, { sizeBytes: 999999999999 }, { sha256: 'bad' }, { versionCode: 6.5 }, { channel: 'play' }]) {
      expect(() => parseAndroidUpdate({ ...release(), ...invalid }, origin)).toThrow();
    }
    expect(() => parseAndroidUpdate(release(), 'http://api.example.invalid')).toThrow();
  });
  it('reads no credentials and rejects offline, unavailable or malformed responses', async () => {
    const fetcher = jest.fn(async () => ({ ok: true, text: async () => JSON.stringify(release()) })) as unknown as typeof fetch;
    expect(await checkAndroidUpdate(origin, fetcher)).toMatchObject({ versionCode: 6 });
    expect(fetcher).toHaveBeenCalledWith(`${origin}/download/latest.json`, expect.objectContaining({ credentials: 'omit' }));
    for (const response of [{ ok: false }, { ok: true, text: async () => 'broken' }, { ok: true, text: async () => 'x'.repeat(8193) }])
      await expect(checkAndroidUpdate(origin, jest.fn(async () => response) as unknown as typeof fetch)).rejects.toThrow();
    await expect(checkAndroidUpdate(origin, jest.fn(async () => { throw new Error('offline'); }) as unknown as typeof fetch)).rejects.toThrow();
  });
  it('opens the store for Play and validated download for direct, never a package installer', async () => {
    const open = jest.fn(async () => {});
    await openAndroidUpdate('play', null, '', open); expect(open).toHaveBeenLastCalledWith(PLAY_UPDATE_URL);
    const update = parseAndroidUpdate(release(), origin)!; await openAndroidUpdate('direct', update, origin, open);
    expect(open).toHaveBeenLastCalledWith(release().apkUrl);
    open.mockClear(); await expect(openAndroidUpdate('direct', { ...update, apkUrl: 'https://bad.invalid/app.apk' }, origin, open)).rejects.toThrow();
    await expect(openAndroidUpdate('direct', null, origin, open)).rejects.toThrow(); expect(open).not.toHaveBeenCalled();
    await expect(openAndroidUpdate('play', null, '', async () => { throw new Error('no browser'); })).rejects.toThrow();
  });
});
