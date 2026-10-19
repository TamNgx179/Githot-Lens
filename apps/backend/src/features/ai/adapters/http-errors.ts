import { AiProviderError, type AiErrorCode, retryAfterMs } from '../ai-provider.error.js';
import type { AiProviderId } from '../ai.types.js';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** Reads at most `limit` bytes of an error body; provider messages are never forwarded to clients. */
export async function readErrorBody(response: Response, limit = 64 * 1024): Promise<unknown> {
  try {
    const text = (await response.text()).slice(0, limit);
    return text ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}

export function statusError(provider: AiProviderId, status: number, code: AiErrorCode, retryAfter?: number) {
  return new AiProviderError(code, provider, `Provider HTTP ${status}.`, retryAfter);
}

export function genericStatusCode(status: number): AiErrorCode {
  if (status === 401 || status === 403) return 'AUTH_REQUIRED';
  if (status === 404) return 'NOT_CONFIGURED';
  if (status === 408) return 'TIMEOUT';
  if (status === 429) return 'RATE_LIMITED';
  if (status >= 500) return 'UNAVAILABLE';
  return 'INVALID_INPUT';
}

export { retryAfterMs };

/** Network failures before any response are UNAVAILABLE; aborts keep their own code. */
export function networkError(provider: AiProviderId, error: unknown, signal: AbortSignal): AiProviderError {
  if (error instanceof AiProviderError) return error;
  if (signal.aborted) return new AiProviderError('ABORTED', provider, 'Request aborted.');
  return new AiProviderError('UNAVAILABLE', provider, 'Provider unreachable.');
}

export async function* bodyChunks(response: Response): AsyncIterable<Uint8Array> {
  if (!response.body) return;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}
