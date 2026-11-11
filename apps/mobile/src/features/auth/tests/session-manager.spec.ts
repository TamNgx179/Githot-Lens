import { AuthFailure, AuthTokens, AuthTransport, RefreshStorage, SessionManager, StaleSessionError } from '../services/session-manager';
const tokens = (suffix = '1'): AuthTokens => ({ accessToken: 'access-' + suffix, refreshToken: 'refresh-' + suffix, expiresIn: 300,
  user: { id: 'user-' + suffix, email: 'synthetic@example.com', roles: ['user'], emailVerified: true } });
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function setup(now?: () => number) {
  let saved: string | null = 'initial-refresh';
  const storage: RefreshStorage = { get: jest.fn(async () => saved), set: jest.fn(async token => { saved = token; }), clear: jest.fn(async () => { saved = null; }) };
  const transport: AuthTransport = { login: jest.fn(async () => tokens()), google: jest.fn(async () => tokens()), refresh: jest.fn(async () => tokens()), logout: jest.fn(async () => ({ ok: true })) };
  return { manager: new SessionManager(storage, transport, now), storage, transport, saved: () => saved };
}
describe('Mobile session — access memory / refresh secure adapter', () => {
  it('keeps an unchecked sign-in in memory across refreshes and signs out on a cold start', async () => {
    const { manager, storage, transport, saved } = setup();
    await manager.login({ email: 'synthetic@example.com', password: 'synthetic' }, false);
    expect(manager.getSnapshot().status).toBe('signed-in');
    expect(saved()).toBeNull();
    (transport.refresh as jest.Mock).mockResolvedValueOnce(tokens('2'));
    await manager.refresh();
    expect(transport.refresh).toHaveBeenCalledWith('refresh-1');
    expect(storage.set).not.toHaveBeenCalled();
    const reopened = new SessionManager(storage, transport, Date.now, true);
    expect(reopened.getSnapshot().status).toBe('restoring');
    await reopened.restore();
    expect(reopened.getSnapshot().status).toBe('signed-out');
    await manager.logout();
    expect(transport.logout).toHaveBeenCalledWith('refresh-2');
  });
  it('refreshes token-only callers before expiry without replaying their action', async () => {
    let now = 1000;
    const { manager, transport } = setup(() => now);
    await manager.refresh();
    now += 269_999;
    expect(await manager.authorized(async token => token)).toBe('access-1');
    expect(transport.refresh).toHaveBeenCalledTimes(1);
    (transport.refresh as jest.Mock).mockResolvedValueOnce(tokens('2'));
    now += 1;
    const action = jest.fn(async token => token);
    expect(await manager.authorized(action)).toBe('access-2');
    expect(action).toHaveBeenCalledTimes(1);
    expect(transport.refresh).toHaveBeenCalledTimes(2);
  });

  it('coalesces expired-token acquisition and never executes actions when refresh fails', async () => {
    let now = 0;
    const { manager, transport } = setup(() => now);
    await manager.refresh(); now = 300_001;
    const gate = deferred<AuthTokens>();
    (transport.refresh as jest.Mock).mockReturnValueOnce(gate.promise);
    const pending = Array.from({ length: 3 }, () => manager.authorized(async token => token));
    gate.resolve(tokens('2'));
    expect(await Promise.all(pending)).toEqual(['access-2', 'access-2', 'access-2']);
    expect(transport.refresh).toHaveBeenCalledTimes(2);
    now += 300_001;
    (transport.refresh as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    const action = jest.fn();
    await expect(manager.authorized(action)).rejects.toThrow('offline');
    expect(action).not.toHaveBeenCalled();
  });
  it('refresh single-flight; storage chỉ nhận refresh, không access', async () => {
    const { manager, storage, transport, saved } = setup();
    await Promise.all(Array.from({ length: 10 }, () => manager.refresh()));
    expect(transport.refresh).toHaveBeenCalledTimes(1); expect(storage.set).toHaveBeenCalledWith('refresh-1');
    expect(saved()).not.toContain('access'); expect(manager.getSnapshot().status).toBe('signed-in');
  });
  it('logout khi refresh đang chờ không resurrect session', async () => {
    const { manager, transport, saved } = setup(); const response = deferred<AuthTokens>(), started = deferred<void>();
    (transport.refresh as jest.Mock).mockImplementation(() => { started.resolve(); return response.promise; });
    const refresh = manager.refresh(); const failed = expect(refresh).rejects.toBeInstanceOf(StaleSessionError);
    await started.promise; await manager.logout(); response.resolve(tokens()); await failed;
    expect(saved()).toBeNull(); expect(manager.getSnapshot().status).toBe('signed-out');
    expect(transport.logout).toHaveBeenCalledWith('refresh-1');
  });
  it('SecureStore write fail thu hồi token mới và không giữ access', async () => {
    const { manager, storage, transport, saved } = setup();
    (storage.set as jest.Mock).mockRejectedValueOnce(new Error('Keychain unavailable'));
    await expect(manager.refresh()).rejects.toThrow(); expect(manager.getSnapshot().status).toBe('storage-error');
    expect(transport.logout).toHaveBeenCalledWith('refresh-1'); expect(saved()).toBeNull();
  });
  it('offline không xóa refresh; phiên 401 thì xóa', async () => {
    const { manager, transport, saved } = setup();
    (transport.refresh as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    await manager.restore(); expect(saved()).toBe('initial-refresh'); expect(manager.getSnapshot().status).toBe('offline');
    (transport.refresh as jest.Mock).mockRejectedValueOnce(new AuthFailure(401));
    await manager.restore(); expect(saved()).toBeNull(); expect(manager.getSnapshot().status).toBe('signed-out');
  });
  it('401 retry đúng một lần; không loop', async () => {
    const { manager, transport } = setup(); await manager.refresh();
    const action = jest.fn(async () => { throw new AuthFailure(401); });
    await expect(manager.authorized(action)).rejects.toBeInstanceOf(AuthFailure);
    expect(action).toHaveBeenCalledTimes(2); expect(transport.refresh).toHaveBeenCalledTimes(2);
  });
  it('response user cũ sau logout không được áp vào user mới', async () => {
    const { manager } = setup(); await manager.refresh();
    const response = deferred<string>(); const running = manager.authorized(() => response.promise);
    const failed = expect(running).rejects.toBeInstanceOf(StaleSessionError);
    await manager.logout(); response.resolve('old-user-data'); await failed;
  });
  it('yêu cầu logout trước switch user; login sau logout giữ token mới', async () => {
    const { manager, saved } = setup(); await manager.refresh();
    await expect(manager.login({ email: 'next@example.com', password: 'synthetic' })).rejects.toThrow('LOGOUT_REQUIRED');
    await manager.logout(); await manager.login({ email: 'next@example.com', password: 'synthetic' });
    expect(saved()).toBe('refresh-1'); expect(manager.getSnapshot().status).toBe('signed-in');
  });
  it('offline restore không bị login ghi đè refresh cũ nếu chưa xóa phiên explicit', async () => {
    const { manager, transport, saved } = setup();
    (transport.refresh as jest.Mock).mockRejectedValueOnce(new Error('offline'));
    await manager.restore();
    await expect(manager.login({ email: 'next@example.com', password: 'synthetic' })).rejects.toThrow('LOGOUT_REQUIRED');
    expect(saved()).toBe('initial-refresh'); expect(transport.login).not.toHaveBeenCalled();
  });
  it('SecureStore read fail không giả offline và không gửi refresh', async () => {
    const { manager, storage, transport } = setup();
    (storage.get as jest.Mock).mockRejectedValueOnce(new Error('device locked'));
    await manager.restore(); expect(manager.getSnapshot().status).toBe('storage-error');
    expect(transport.refresh).not.toHaveBeenCalled();
  });
});
