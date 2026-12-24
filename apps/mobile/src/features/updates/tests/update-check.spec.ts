import { checkUpdate, parseUpdate, snoozeValue } from '../update-check';
import { ANDROID_BUILD } from '../release-info';

const release = (over = {}) => ({ release: { versionName: '0.2.0', versionCode: 9, minVersionCode: 0, ...over } });
describe('update check', () => {
  afterEach(() => { jest.restoreAllMocks(); });
  it('reports only a newer version', () => {
    expect(parseUpdate(release(), 8)).toEqual({ versionName: '0.2.0', versionCode: 9, required: false });
    expect(parseUpdate(release(), 9)).toBeNull(); expect(parseUpdate(release(), 10)).toBeNull();
  });
  it('requires the update only below the minimum and when a newer version exists', () => {
    expect(parseUpdate(release({ minVersionCode: 9 }), 8)?.required).toBe(true);
    expect(parseUpdate(release({ minVersionCode: 8 }), 8)?.required).toBe(false);
    expect(parseUpdate(release({ minVersionCode: 50 }), 9)).toBeNull();
  });
  it('ignores malformed answers', () => {
    for (const bad of [null, undefined, 'x', {}, { release: null }, { release: 'x' }, release({ versionName: '0.2.0 <b>' }), release({ versionName: 2 }), release({ versionCode: '9' }), release({ versionCode: 9.5 })]) expect(parseUpdate(bad, 1)).toBeNull();
    expect(parseUpdate(release({ minVersionCode: 'x' }), 8)?.required).toBe(false);
  });
  it('asks the public endpoint without credentials and stays silent on any failure', async () => {
    const fetcher = jest.fn(async () => new Response(JSON.stringify(release({ versionCode: ANDROID_BUILD.versionCode + 1 })), { status: 200 }));
    global.fetch = fetcher as never;
    expect(await checkUpdate('https://api.example.test')).toMatchObject({ versionName: '0.2.0' });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.example.test/v1/app-release/android'); expect(init.credentials).toBe('omit'); expect(init.headers).not.toHaveProperty('Authorization');
    global.fetch = jest.fn(async () => { throw new Error('offline'); }) as never; expect(await checkUpdate('https://api.example.test')).toBeUndefined();
    global.fetch = jest.fn(async () => new Response('{}', { status: 404 })) as never; expect(await checkUpdate('https://api.example.test')).toBeUndefined();
    expect(await checkUpdate('')).toBeNull();
  });
  it('snoozes one version for one day', () => {
    const update = parseUpdate(release(), 1)!, day = new Date(2026, 11, 24, 9);
    expect(snoozeValue(update, day)).toBe(snoozeValue(update, new Date(2026, 11, 24, 23)));
    expect(snoozeValue(update, day)).not.toBe(snoozeValue(update, new Date(2026, 11, 25, 0)));
    expect(snoozeValue(update, day)).not.toBe(snoozeValue({ ...update, versionCode: 10 }, day));
  });
});
