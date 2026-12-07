import { Inject, Injectable, Optional } from '@nestjs/common';
import { AiProviderError, type AiErrorCode } from './ai-provider.error.js';
import { AiBudget } from './ai-budget.js';
import { AiUsageMeter } from './ai-usage.js';
import { AI_PROVIDER, type AiEvent, type AiProvider, type AiRequest } from './ai.types.js';
import { AI_CONFIG, AI_FALLBACK_PROVIDER } from './ai.tokens.js';
import type { AiConfig } from './ai.config.js';
import { ProviderGate } from './provider-gate.js';
import { withTimeouts } from './stream/with-timeouts.js';
import { assertToolDefinitions } from './tool-calls.js';

/** Availability failures only: safety/auth/policy/input errors never move to another provider (BR-44). */
const FALLBACK_CODES: ReadonlySet<AiErrorCode> = new Set(['RATE_LIMITED', 'QUOTA_EXHAUSTED', 'COOLDOWN', 'UNAVAILABLE', 'TIMEOUT']);

/**
 * Single entry point for chat (Thanh) and worker handlers (Tâm). Applies the provider gate,
 * Lens budget, spec timeouts and tool allowlist; does not retry or log content. Switches at most
 * once, to the opt-in backup provider, and only before any event reached the caller.
 */
@Injectable()
export class AiGateway {
  constructor(
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    @Inject(AI_CONFIG) private readonly config: AiConfig,
    private readonly gate: ProviderGate,
    private readonly budget: AiBudget = new AiBudget(config.budget),
    @Optional() @Inject(AI_FALLBACK_PROVIDER) private readonly fallback: AiProvider | null = null,
    @Optional() private readonly usage: AiUsageMeter | null = null,
  ) {}

  /** Admin view: daily counters (calls, tokens, errors) for cost/quota measurement; null without a meter. */
  async usageSummary(days = 7) {
    return this.usage ? this.usage.summary(days) : null;
  }

  get providerInfo() {
    return { id: this.provider.id, model: this.provider.model, ...this.gate.status(this.provider.id, this.provider.model) };
  }

  /** Admin view: gate state of the main and the backup provider, read from the shared store. */
  async gateStatus() {
    const providers = [this.provider, ...(this.fallback ? [this.fallback] : [])];
    return Promise.all(providers.map(async (p, index) => {
      let shared = true;
      try { await this.gate.sync(p.id, p.model); } catch { shared = false; }
      const state = this.gate.status(p.id, p.model);
      return { id: p.id, model: p.model, role: index ? 'fallback' as const : 'primary' as const, shared, blocked: state.blocked,
        reason: state.blocked ? state.reason : null, retryAt: state.blocked && state.retryAt ? state.retryAt.toISOString() : null };
    }));
  }

  /** Operator resume after a quota was restored at the provider. Returns false for an unknown provider id. */
  async resumeProvider(id: string): Promise<boolean> {
    const target = [this.provider, this.fallback].find((p) => p?.id === id);
    if (!target) return false;
    await this.gate.resume(target.id, target.model);
    return true;
  }

  async *stream(request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
    assertToolDefinitions(request.tools);
    if (!request.messages.length) throw new AiProviderError('INVALID_INPUT', this.provider.id, 'No messages.');
    let emitted = false;
    try {
      for await (const event of this.run(this.provider, request, signal)) {
        emitted = true;
        yield event;
      }
    } catch (error) {
      if (emitted || signal.aborted || !(error instanceof AiProviderError) || !this.canFallBack(error, request)) throw error;
      yield* this.run(this.fallback!, request, signal);
    }
  }

  private canFallBack(error: AiProviderError, request: AiRequest): boolean {
    const backup = this.fallback;
    if (!backup || error.partial || !FALLBACK_CODES.has(error.code)) return false;
    if (!request.consentedProviders?.includes(backup.id)) return false;
    // Capability/context check: a request the backup cannot hold whole is not trimmed to fit.
    const chars = request.instructions.length + request.messages.reduce((sum, m) => sum + m.text.length, 0);
    return backup.id !== 'groq' || chars <= this.config.groq.maxInputChars;
  }

  private async *run(provider: AiProvider, request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
    let sentAt: number | null = null;
    let counted = false;
    try {
      const maxOutputTokens = this.budget.limitRequest(provider.id, request);
      // Shared with the worker/API: a 429 or exhausted quota seen by the other process stops this call too.
      await this.gate.sync(provider.id, provider.model);
      this.gate.check(provider.id, provider.model);
      // Counted before the call: a timeout after the provider accepted the request still cost a call.
      await this.budget.consume(provider.id, provider.model, request.ownerId);
      const bounded: AiRequest = { ...request, maxOutputTokens };
      sentAt = performance.now();
      let completed = false;
      for await (const event of withTimeouts(provider.id, (s) => provider.stream(bounded, s), this.config.timeouts, signal)) {
        if (completed) throw new AiProviderError('INVALID_OUTPUT', provider.id, 'Event after complete.');
        if (event.type === 'complete') {
          completed = true;
          counted = true;
          // Fire and forget: the counter never delays or fails the answer.
          void this.usage?.recordCompletion(provider.id, provider.model, event.usage, performance.now() - sentAt);
        }
        yield event;
      }
      if (!completed) throw new AiProviderError('INVALID_OUTPUT', provider.id, 'Stream ended without complete.');
    } catch (error) {
      // `calls` counts only requests that reached the provider; refusals by budget/gate count as errors only.
      const code = error instanceof AiProviderError ? error.code : 'OTHER';
      void this.usage?.record(provider.id, provider.model, {
        calls: sentAt === null || counted ? 0 : 1, error: code, latencyMs: sentAt === null || counted ? 0 : performance.now() - sentAt,
      });
      if (error instanceof AiProviderError && sentAt !== null) await this.gate.record(error, provider.model);
      throw error;
    }
  }
}
