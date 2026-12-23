/**
 * Admin API client. Uses the existing Lens web session (no second password system): login/refresh
 * with `X-Lens-Client: web`; the refresh token lives only in the httpOnly `__Secure-` cookie and the
 * access token only in memory. A 401 triggers one refresh, then one retry. A 403 is surfaced without
 * repeating the operation or prompting for a second factor.
 */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly body: Record<string, unknown> = {}) { super(code); }
}
export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

export class AdminClient {
  private accessToken: string | null = null;
  private refreshing: Promise<boolean> | null = null;
  onSessionExpired: (() => void) | null = null;
  constructor(private readonly fetchImpl: Fetch = (input, init) => fetch(input, init), private readonly base = '') {}

  get signedIn() { return this.accessToken !== null; }

  async login(email: string, password: string) {
    const body = await this.raw('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, false);
    this.accessToken = typeof body.accessToken === 'string' ? body.accessToken : null;
    if (!this.accessToken) throw new ApiError(500, 'LOGIN_RESPONSE_INVALID');
  }
  /** Restores a session from the refresh cookie (page reload). False means "show login". */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.raw('/v1/auth/refresh', { method: 'POST', body: '{}' }, false)
      .then(body => { this.accessToken = typeof body.accessToken === 'string' ? body.accessToken : null; return this.accessToken !== null; })
      .catch(() => { this.accessToken = null; return false; })
      .finally(() => { this.refreshing = null; });
    return this.refreshing;
  }
  async logout() {
    try { await this.raw('/v1/auth/logout', { method: 'POST', body: '{}' }, false); } catch { /* cookie is cleared server-side when reachable */ }
    this.accessToken = null;
  }

  get<T>(path: string) { return this.call<T>(path, { method: 'GET' }); }
  patch<T>(path: string, body: unknown) { return this.call<T>(path, { method: 'PATCH', body: JSON.stringify(body) }); }
  post<T>(path: string, body: unknown) { return this.call<T>(path, { method: 'POST', body: JSON.stringify(body) }); }

  private call<T>(path: string, init: RequestInit): Promise<T> {
    return this.authorized<T>(path, init);
  }

  private async authorized<T>(path: string, init: RequestInit): Promise<T> {
    if (!this.accessToken && !await this.refresh()) { this.onSessionExpired?.(); throw new ApiError(401, 'SESSION_INVALID'); }
    try { return await this.raw(path, init, true) as T; }
    catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      if (!await this.refresh()) { this.onSessionExpired?.(); throw error; }
      try { return await this.raw(path, init, true) as T; }
      catch (retryError) { if (retryError instanceof ApiError && retryError.status === 401) { this.accessToken = null; this.onSessionExpired?.(); } throw retryError; }
    }
  }

  private async raw(path: string, init: RequestInit, bearer: boolean): Promise<Record<string, unknown>> {
    const headers: Record<string, string> = { 'X-Lens-Client': 'web', Accept: 'application/json' };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    if (bearer && this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let response: Response;
    try { response = await this.fetchImpl(this.base + path, { ...init, headers, credentials: 'same-origin', cache: 'no-store' }); }
    catch { throw new ApiError(0, 'NETWORK'); }
    const body = await response.json().catch(() => ({})) as Record<string, unknown>;
    if (!response.ok) throw new ApiError(response.status, typeof body.code === 'string' ? body.code : 'HTTP_' + response.status, body);
    return body;
  }
}

export type MfaState = 'setup-required' | 'required' | 'verified';
export type AdminMe = { userId: string; roles: string[]; canWrite: boolean };
export type MfaSetup = { secret: string; otpauthUri: string; expiresInSeconds: number };
export type Flag = { key: string; label: string; description: string; enabled: boolean; revision: number; updatedAt: string | null; updatedBy: string | null; reason: string | null };
export type AuditItem = { id: string; at: string; actorId: string; action: string; target: string; before: Record<string, unknown>; after: Record<string, unknown>; reason: string };
export type ReportItem = { id: string; createdAt: string; reason: string; excerpt: string; note: string; model: string | null; status: string; ownerRef: string; triagedAt: string | null };
export type Page<T> = { items: T[]; next: string | null };
export type FeatureGate = { configured: boolean; flag: boolean };
export type ProviderGateStatus = { id: string; model: string; role: 'primary' | 'fallback'; shared: boolean; blocked: boolean;
  reason: 'RATE_LIMITED' | 'QUOTA_EXHAUSTED' | null; retryAt: string | null };
export type AiUsageDay = { date: string; provider: string; model: string; calls: number; completed: number; usageMissing: number;
  inputTokens: number; outputTokens: number; latencyMsSum: number; embedBatches: number; embedTexts: number; errors: Record<string, number> };
export type CalendarLimits = { configured: boolean; ok: boolean; policy?: { projectPerMinute: number; connectionPerMinute: number };
  used?: number; quotaPaused?: boolean; blocked?: boolean; retryAt?: string | null; observedSince?: string | null;
  history?: { date: string; lensRate: number; lensQuota: number; googleRate: number; googleQuota: number }[] };
export type ZaloUsage = { configured: boolean; ok: boolean; level?: 'normal' | 'saving' | 'critical' | 'exhausted'; month?: string; sent?: number; skipped?: number; limit?: number; observedSince?: string | null;
  days?: { date: string; sent: number; skipped: number }[]; users?: number; userLimit?: number; groups?: number; groupLimit?: number; retryAt?: string | null };
export type AdminStatus = {
  generatedAt: string;
  release: { image: string | null; apiStartedAt: string; node: string };
  database: { ok: boolean; latencyMs: number | null };
  worker: { configured: boolean; ready: boolean; heartbeatAgeMs: number | null };
  jobs: { ok: boolean; byState: Record<string, number> | null };
  push: { ok: boolean; last24h: Record<string, number> | null };
  reports: { ok: boolean; open: number | null };
  features: Record<string, FeatureGate>;
  rag?: { ok: boolean; live: number | null; expiredPendingCleanup: number | null };
  accountCleanup?: { ok: boolean; pending: number | null; attention: number | null };
  rateLimits?: { calendar: CalendarLimits; zalo?: ZaloUsage };
  ai: { provider: string | null; fallback?: string | null; gate?: ProviderGateStatus[] | null; usage?: AiUsageDay[] | null };
};

/** Short Vietnamese message for an API error; never echoes server internals. */
export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Đã có lỗi. Hãy thử lại.';
  switch (error.code) {
    case 'ZALO_NOT_PAUSED': return 'Bot đang gửi bình thường, không cần thử lại.';
    case 'NETWORK': return 'Không kết nối được máy chủ.';
    case 'SESSION_INVALID': return 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.';
    case 'ROLE_FORBIDDEN': return 'Tài khoản không có quyền thực hiện thao tác này.';
    case 'FLAG_REVISION_CONFLICT': return 'Cờ đã được người khác thay đổi. Đã tải lại giá trị mới, hãy kiểm tra rồi thử lại.';
    case 'REPORT_ALREADY_TRIAGED': return 'Báo cáo đã được người khác xử lý. Đã tải lại danh sách.';
    case 'FLAG_STORE_UNAVAILABLE': case 'REPORT_UNAVAILABLE': return 'Chưa lưu được (CSDL/audit lỗi). Không có thay đổi nào được ghi.';
    case 'REASON_REQUIRED': return 'Cần lý do 5–200 ký tự.';
    case 'GATE_UNAVAILABLE': return 'Chưa mở lại được (Redis lỗi). Provider vẫn đang tạm dừng.';
    case 'PROVIDER_UNKNOWN': return 'Provider này không được cấu hình.';
    case 'AUTH_RATE_LIMIT': return 'Quá nhiều lần thử. Hãy đợi rồi thử lại.';
    case 'ORIGIN_FORBIDDEN': return 'Origin trang quản trị chưa nằm trong WEB_ORIGINS của API.';
    case 'MFA_CODE_INVALID': return 'Mã xác thực không đúng. Kiểm tra giờ trên điện thoại rồi nhập mã mới.';
    case 'MFA_CODE_REUSED': return 'Mã này đã được dùng. Đợi mã kế tiếp (30 giây) rồi nhập lại.';
    case 'MFA_LOCKED': return 'Sai mã quá 5 lần. Xác thực bị khóa 15 phút; thao tác này đã được ghi audit.';
    case 'MFA_SETUP_EXPIRED': return 'Phiên đăng ký đã hết hạn (10 phút). Hãy tạo khóa mới.';
    case 'MFA_ALREADY_ENABLED': return 'Tài khoản đã bật MFA. Mất thiết bị thì nhờ chủ dự án reset trên máy chủ.';
    case 'MFA_REQUIRED': case 'MFA_STEP_UP_REQUIRED': return 'Cần nhập mã xác thực để tiếp tục.';
    case 'MFA_SETUP_REQUIRED': return 'Cần bật xác thực hai bước trước khi dùng trang quản trị.';
    default: return error.status === 400 ? 'Dữ liệu chưa hợp lệ (lý do cần 5–300 ký tự).' : error.status === 401 ? 'Email hoặc mật khẩu không đúng.' : 'Đã có lỗi. Hãy thử lại.';
  }
}
