import { Inject, Injectable } from '@nestjs/common';
import { AiProviderError } from './ai-provider.error.js';
import { AiBudget } from './ai-budget.js';
import { AI_PROVIDER, type AiEvent, type AiProvider, type AiRequest } from './ai.types.js';
import { AI_CONFIG } from './ai.tokens.js';
import type { AiConfig } from './ai.config.js';
import { ProviderGate } from './provider-gate.js';
import { withTimeouts } from './stream/with-timeouts.js';
import { assertToolDefinitions } from './tool-calls.js';

/**
 * Single entry point for chat (Thanh) and worker handlers (Tâm). Applies the provider gate,
 * Lens budget, spec timeouts and tool allowlist; does not retry, switch provider or log content.
 */
@Injectable()
export class AiGateway {
  constructor(
    @Inject(AI_PROVIDER) private readonly provider: AiProvider,
    @Inject(AI_CONFIG) private readonly config: AiConfig,
    private readonly gate: ProviderGate,
    private readonly budget: AiBudget = new AiBudget(config.budget),
  ) {}

  get providerInfo() {
    return { id: this.provider.id, model: this.provider.model, configured: this.config.enabled !== false, ...this.gate.status(this.provider.id, this.provider.model) };
  }

  async *stream(request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
    assertToolDefinitions(request.tools);
    if (!request.messages.length) throw new AiProviderError('INVALID_INPUT', this.provider.id, 'No messages.');
    const maxOutputTokens = this.budget.limitRequest(this.provider.id, request);
    this.gate.check(this.provider.id, this.provider.model);
    // Counted before the call: a timeout after the provider accepted the request still cost a call.
    await this.budget.consume(this.provider.id, this.provider.model, request.ownerId);
    const bounded: AiRequest = { ...request, maxOutputTokens };
    let completed = false;
    try {
      for await (const event of withTimeouts(this.provider.id, (s) => this.provider.stream(bounded, s), this.config.timeouts, signal)) {
        if (completed) throw new AiProviderError('INVALID_OUTPUT', this.provider.id, 'Event after complete.');
        if (event.type === 'complete') completed = true;
        yield event;
      }
      if (!completed) throw new AiProviderError('INVALID_OUTPUT', this.provider.id, 'Stream ended without complete.');
    } catch (error) {
      if (error instanceof AiProviderError) this.gate.record(error, this.provider.model);
      throw error;
    }
  }
}
