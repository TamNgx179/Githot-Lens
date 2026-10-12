import { chmod, readFile, rename, writeFile } from 'node:fs/promises';
import { AiProviderError } from '../../ai-provider.error.js';
import { type FetchLike, readErrorBody, retryAfterMs } from '../http-errors.js';

/** Shape written by `codex login` (Codex CLI) and imported the same way Hermes Agent does. */
interface CodexAuthFile {
  tokens?: { access_token?: string; refresh_token?: string; id_token?: string; account_id?: string };
  last_refresh?: string;
  [key: string]: unknown;
}

export interface CodexAccess {
  accessToken: string;
  accountId?: string;
  residency?: string;
}

const REFRESH_SKEW_MS = 120_000;
const RELOGIN_CODES = new Set(['invalid_grant', 'invalid_token', 'invalid_request', 'refresh_token_reused']);

/**
 * Server-side credential holder for the team demo account. The file lives outside the repo
 * (CODEX_AUTH_FILE); tokens are never logged, queued or returned to clients (BR-45).
 * Refresh is single-flight; a rejected refresh token marks the store dead so we stop replaying it
 * until a person runs `codex login` again and restarts the API (E-71).
 */
export class CodexCredentialStore {
  private refreshing?: Promise<CodexAccess>;
  private dead = false;

  constructor(
    private readonly authFile: string,
    private readonly tokenUrl: string,
    private readonly clientId: string,
    private readonly fetchFn: FetchLike = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  async access(): Promise<CodexAccess> {
    this.assertAlive();
    const file = await this.read();
    const token = file.tokens?.access_token;
    if (token && !this.expiring(token)) return toAccess(token, file);
    return this.refresh();
  }

  /** Forces a refresh (after a 401) unless another caller already refreshed. */
  refresh(): Promise<CodexAccess> {
    this.assertAlive();
    this.refreshing ??= this.doRefresh().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }

  private async doRefresh(): Promise<CodexAccess> {
    const file = await this.read();
    const refreshToken = file.tokens?.refresh_token;
    if (!refreshToken) return this.kill('Codex credential has no refresh_token.');
    let response: Response;
    try {
      response = await this.fetchFn(this.tokenUrl, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json', 'user-agent': 'GithotLens/0.1.0' },
        body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: this.clientId }).toString(),
      });
    } catch {
      throw new AiProviderError('UNAVAILABLE', 'codex', 'Codex token endpoint unreachable.');
    }
    if (response.status === 429) {
      throw new AiProviderError('RATE_LIMITED', 'codex', 'Codex token endpoint rate limited.', retryAfterMs(response.headers.get('retry-after')));
    }
    if (!response.ok) {
      const body = await readErrorBody(response) as { error?: string | { code?: string; type?: string } } | undefined;
      const code = typeof body?.error === 'string' ? body.error : body?.error?.code ?? body?.error?.type;
      if (response.status === 401 || response.status === 403 || (code && RELOGIN_CODES.has(code))) {
        return this.kill(`Codex refresh rejected (${code ?? response.status}).`);
      }
      throw new AiProviderError('UNAVAILABLE', 'codex', `Codex token refresh HTTP ${response.status}.`);
    }
    const payload = await response.json().catch(() => undefined) as { access_token?: string; refresh_token?: string; id_token?: string } | undefined;
    const accessToken = payload?.access_token?.trim();
    if (!accessToken) throw new AiProviderError('UNAVAILABLE', 'codex', 'Codex refresh response missing access_token.');
    const next: CodexAuthFile = {
      ...file,
      tokens: {
        ...file.tokens,
        access_token: accessToken,
        // Refresh tokens rotate: persist the new one or the next refresh fails as "reused".
        refresh_token: payload?.refresh_token?.trim() || refreshToken,
        ...(payload?.id_token ? { id_token: payload.id_token } : {}),
      },
      last_refresh: new Date(this.now()).toISOString(),
    };
    await this.write(next);
    return toAccess(accessToken, next);
  }

  private expiring(token: string): boolean {
    const exp = jwtClaims(token).exp;
    return typeof exp !== 'number' || exp * 1000 <= this.now() + REFRESH_SKEW_MS;
  }

  private async read(): Promise<CodexAuthFile> {
    try {
      const parsed = JSON.parse(await readFile(this.authFile, 'utf8')) as CodexAuthFile;
      if (!parsed || typeof parsed !== 'object') throw new Error('shape');
      return parsed;
    } catch {
      throw new AiProviderError('NOT_CONFIGURED', 'codex', 'CODEX_AUTH_FILE missing or unreadable.');
    }
  }

  private async write(file: CodexAuthFile): Promise<void> {
    const temp = `${this.authFile}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    await rename(temp, this.authFile);
    await chmod(this.authFile, 0o600).catch(() => undefined);
  }

  private kill(message: string): never {
    this.dead = true;
    throw new AiProviderError('AUTH_REQUIRED', 'codex', `${message} Run \`codex login\` and restart the API.`);
  }

  private assertAlive(): void {
    if (this.dead) throw new AiProviderError('AUTH_REQUIRED', 'codex', 'Codex credential is dead; log in again.');
  }
}

/** Decodes JWT claims without verifying: only used to read expiry/account hints for our own token. */
export function jwtClaims(token: string): Record<string, unknown> {
  try {
    const part = token.split('.')[1];
    return part ? JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function toAccess(accessToken: string, file: CodexAuthFile): CodexAccess {
  const auth = (jwtClaims(accessToken)['https://api.openai.com/auth'] ?? {}) as Record<string, unknown>;
  const accountId = typeof auth.chatgpt_account_id === 'string' ? auth.chatgpt_account_id : file.tokens?.account_id;
  const residency = auth.chatgpt_data_residency ?? auth.chatgpt_compute_residency;
  return { accessToken, accountId, residency: typeof residency === 'string' && residency.trim() ? residency.trim() : undefined };
}
