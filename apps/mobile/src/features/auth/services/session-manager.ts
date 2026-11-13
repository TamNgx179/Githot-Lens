import type { UserProfile, LoginInput } from '../types/auth.types';
export interface AuthTokens { accessToken: string; refreshToken: string; expiresIn: number; user: UserProfile }
export interface RefreshStorage { get(): Promise<string | null>; set(token: string): Promise<void>; clear(): Promise<void> }
export interface AuthTransport { login(input: LoginInput): Promise<AuthTokens>; google(idToken: string): Promise<AuthTokens>; refresh(token: string): Promise<AuthTokens>; logout(token: string): Promise<unknown> }
export interface AuthSnapshot { user: UserProfile | null; status: 'signed-out' | 'restoring' | 'signed-in' | 'offline' | 'storage-error' }
export class AuthFailure extends Error { constructor(public readonly status: number, public readonly code = 'AUTH_REQUEST_FAILED') { super(code); } }
export class StaleSessionError extends Error { constructor() { super('SESSION_CHANGED'); } }

/** Chỉ một instance trong app; access token không bao giờ đi qua storage. */
export class SessionManager {
  private accessToken: string | null = null;
  private transientRefreshToken: string | null = null;
  private accessExpiresAt = 0;
  private generation = 0;
  private snapshot: AuthSnapshot = { user: null, status: 'signed-out' };
  private listeners = new Set<() => void>();
  private refreshing: Promise<string> | null = null;
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private readonly storage: RefreshStorage, private readonly transport: AuthTransport, private readonly now = Date.now, startupRestore = false) {
    if (startupRestore) this.snapshot = { user: null, status: 'restoring' };
  }
  getSnapshot = () => this.snapshot;
  /** Identity lifecycle only; token refresh is not a new session. Never expose token material. */
  get sessionEpoch(): number { return this.generation; }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private update(user: UserProfile | null, status: AuthSnapshot['status']) {
    this.snapshot = { user, status }; this.listeners.forEach(listener => listener());
  }
  private write(action: () => Promise<void>) {
    const next = this.writes.then(action, action); this.writes = next.catch(() => undefined); return next;
  }
  private async discard(token: string) { try { await this.transport.logout(token); } catch { /* Best effort; server TTL vẫn giới hạn. */ } }
  private async accept(result: AuthTokens, generation: number, remember: boolean) {
    const receivedAt = this.now();
    if (generation !== this.generation) { await this.discard(result.refreshToken); throw new StaleSessionError(); }
    try {
      await this.write(async () => {
        if (generation !== this.generation) throw new StaleSessionError();
        if (remember) await this.storage.set(result.refreshToken);
      });
    } catch (error) {
      await this.discard(result.refreshToken);
      if (generation === this.generation) {
        this.accessToken = null; this.update(null, 'storage-error');
        await this.write(() => this.storage.clear()).catch(() => undefined);
      }
      throw error;
    }
    if (generation !== this.generation) { await this.discard(result.refreshToken); throw new StaleSessionError(); }
    this.transientRefreshToken = remember ? null : result.refreshToken;
    this.accessToken = result.accessToken;
    this.accessExpiresAt = receivedAt + (Number.isFinite(result.expiresIn) && result.expiresIn > 0 ? result.expiresIn * 1000 : 0);
    this.update(result.user, 'signed-in');
    return result.accessToken;
  }
  async login(input: LoginInput, remember = true) { return this.signIn(() => this.transport.login(input), remember); }
  async google(idToken: string) { return this.signIn(() => this.transport.google(idToken), true); }
  async completeOAuth(action: () => Promise<AuthTokens>, remember = true) { return this.signIn(action, remember); }
  private async signIn(action: () => Promise<AuthTokens>, remember: boolean) {
    // Không switch account ngầm; phải logout hoàn tất trước.
    if (this.snapshot.status !== 'signed-out' || this.refreshing) throw new Error('LOGOUT_REQUIRED');
    const generation = ++this.generation;
    this.accessToken = null; await this.write(() => this.storage.clear());
    return this.accept(await action(), generation, remember);
  }
  async restore() {
    this.update(null, 'restoring');
    try { await this.refresh(); }
    catch (error) {
      if (error instanceof StaleSessionError) return;
      if (this.snapshot.status !== 'storage-error') this.update(null, error instanceof AuthFailure && error.status === 401 ? 'signed-out' : 'offline');
    }
  }
  refresh(): Promise<string> {
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    const task = (async () => {
      await this.writes;
      let token: string | null;
      const transient = this.transientRefreshToken;
      try { token = transient ?? await this.storage.get(); }
      catch (error) {
        if (generation === this.generation) { this.accessToken = null; this.update(null, 'storage-error'); }
        throw error;
      }
      if (generation !== this.generation) throw new StaleSessionError();
      if (!token) { this.accessToken = null; this.update(null, 'signed-out'); throw new AuthFailure(401); }
      try { return await this.accept(await this.transport.refresh(token), generation, !transient); }
      catch (error) {
        if (generation === this.generation && error instanceof AuthFailure && error.status === 401) {
          this.accessToken = null; this.transientRefreshToken = null; this.update(null, 'signed-out'); await this.write(() => this.storage.clear());
        }
        throw error;
      }
    })();
    this.refreshing = task;
    void task.finally(() => { if (this.refreshing === task) this.refreshing = null; }).catch(() => undefined);
    return task;
  }
  async logout() {
    const transient = this.transientRefreshToken;
    ++this.generation; this.accessToken = null; this.transientRefreshToken = null; this.update(null, 'signed-out');
    let token: string | null = transient;
    try {
      await this.write(async () => { try { token = transient ?? await this.storage.get(); } finally { await this.storage.clear(); } });
    } catch (error) { this.update(null, 'storage-error'); throw error; }
    if (token) await this.discard(token);
  }
  async authorized<T>(action: (token: string) => Promise<T>) {
    const generation = this.generation;
    // Token-only callers cannot surface an HTTP 401 through action(). Refresh before handing
    // them an expired token; mutations still execute once with the acquired credential.
    const token = this.accessToken && this.now() < this.accessExpiresAt - 30_000 ? this.accessToken : await this.refresh();
    if (generation !== this.generation) throw new StaleSessionError();
    try {
      const result = await action(token);
      if (generation !== this.generation) throw new StaleSessionError();
      return result;
    } catch (error) {
      if (!(error instanceof AuthFailure) || error.status !== 401 || generation !== this.generation) throw error;
      // Nếu request khác đã refresh thì dùng token mới, không xoay thêm lần nữa.
      const next = this.accessToken && this.accessToken !== token ? this.accessToken : await this.refresh();
      if (generation !== this.generation) throw new StaleSessionError();
      const result = await action(next); // Retry đúng một lần, không loop.
      if (generation !== this.generation) throw new StaleSessionError();
      return result;
    }
  }
}
