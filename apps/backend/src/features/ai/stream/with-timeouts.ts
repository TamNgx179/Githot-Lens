import { AiProviderError } from '../ai-provider.error.js';
import type { AiEvent, AiProviderId } from '../ai.types.js';
import type { AiTimeouts } from '../ai.config.js';

/**
 * Runs a provider stream under the spec timeouts and the caller's abort signal.
 * The inner stream receives a linked signal so the HTTP request is cancelled on any stop.
 * Errors after the first delta are marked partial (never retried or stitched, BR-08).
 */
export async function* withTimeouts(
  provider: AiProviderId,
  start: (signal: AbortSignal) => AsyncIterable<AiEvent>,
  timeouts: AiTimeouts,
  callerSignal: AbortSignal,
): AsyncGenerator<AiEvent> {
  const controller = new AbortController();
  const stopOnCaller = () => controller.abort(callerSignal.reason);
  if (callerSignal.aborted) stopOnCaller();
  else callerSignal.addEventListener('abort', stopOnCaller, { once: true });
  const startedAt = Date.now();
  let gotEvent = false;
  let partial = false;
  const iterator = start(controller.signal)[Symbol.asyncIterator]();
  try {
    while (true) {
      if (controller.signal.aborted) throw new AiProviderError('ABORTED', provider, 'Request aborted.', undefined, partial);
      const remainingTotal = timeouts.totalMs - (Date.now() - startedAt);
      const wait = Math.min(remainingTotal, gotEvent ? timeouts.idleMs : timeouts.firstEventMs);
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<'timeout'>((resolve) => { timer = setTimeout(() => resolve('timeout'), Math.max(0, wait)); });
      const aborted = new Promise<'aborted'>((resolve) => controller.signal.addEventListener('abort', () => resolve('aborted'), { once: true }));
      let next: IteratorResult<AiEvent> | 'timeout' | 'aborted';
      try {
        next = await Promise.race([iterator.next(), timeout, aborted]);
      } catch (error) {
        throw toProviderError(provider, error, partial);
      } finally {
        clearTimeout(timer);
      }
      if (next === 'aborted') throw new AiProviderError('ABORTED', provider, 'Request aborted.', undefined, partial);
      if (next === 'timeout') {
        controller.abort(new Error('AI_TIMEOUT'));
        const phase = remainingTotal <= wait ? 'total' : gotEvent ? 'idle' : 'first-event';
        throw new AiProviderError('TIMEOUT', provider, `Provider ${phase} timeout.`, undefined, partial);
      }
      if (next.done) return;
      gotEvent = true;
      if (next.value.type === 'delta') partial = true;
      yield next.value;
    }
  } finally {
    callerSignal.removeEventListener('abort', stopOnCaller);
    if (!controller.signal.aborted) controller.abort(new Error('AI_STREAM_CLOSED'));
    void iterator.return?.().catch(() => undefined);
  }
}

function toProviderError(provider: AiProviderId, error: unknown, partial: boolean): AiProviderError {
  if (error instanceof AiProviderError) return partial ? error.withPartial() : error;
  return new AiProviderError('UNAVAILABLE', provider, 'Provider stream failed.', undefined, partial);
}
