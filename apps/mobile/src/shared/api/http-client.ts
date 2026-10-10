export type HttpMethod = 'POST' | 'GET' | 'PATCH' | 'DELETE';
export type HttpErrorFactory = (status: number, code: string) => Error;

/** Transport chung: không giữ token, không tự retry thao tác ghi hoặc refresh. */
export function createHttpClient(baseUrl: string, errorFactory: HttpErrorFactory, fallbackCode: string) {
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' && !(typeof __DEV__ !== 'undefined' && __DEV__ && url.protocol === 'http:')) throw new Error('AUTH_REQUIRES_HTTPS');
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('INVALID_API_URL');
  const base = baseUrl.replace(/\/$/, '');
  return async function request<T>(path: string, method: HttpMethod, body?: object, accessToken?: string): Promise<T> {
    // Chỉ chấp nhận route tương đối; không gửi bearer token tới origin khác.
    if (!/^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/i.test(path)) throw new Error('INVALID_API_PATH');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(base + '/v1/' + path, {
        method, credentials: 'omit', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'X-Lens-Client': 'mobile', ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({}));
        throw errorFactory(response.status, error && typeof error.code === 'string' ? error.code : fallbackCode);
      }
      return await response.json() as T;
    } finally { clearTimeout(timeout); }
  };
}
