import { Module } from '@nestjs/common';
import { AI_PROVIDER, type AiProvider, type EmbeddingProvider } from './ai.types.js';
import { AI_CONFIG, EMBEDDING_PROVIDER } from './ai.tokens.js';
import { type AiConfig, readAiRuntimeConfig } from './ai.config.js';
import { AiProviderError } from './ai-provider.error.js';
import { AiGateway } from './ai-gateway.service.js';
import { AiBudget, BudgetedEmbeddingProvider, MemoryBudgetStore, RedisBudgetStore } from './ai-budget.js';
import { ProviderGate } from './provider-gate.js';
import { FakeAiAdapter } from './adapters/fake.adapter.js';
import { GeminiAdapter } from './adapters/gemini.adapter.js';
import { CodexAdapter } from './adapters/codex/codex.adapter.js';
import { CodexCredentialStore } from './adapters/codex/codex-credentials.js';

/** Builds the chat provider selected by AI_PROVIDER; no runtime fallback to another provider. */
export function createAiProvider(config: AiConfig): AiProvider {
  if (config.enabled === false) return { id: 'gemini', model: 'unconfigured', async *stream() {
    throw new AiProviderError('NOT_CONFIGURED', 'gemini', 'AI is not configured.');
  } };
  switch (config.provider) {
    case 'gemini':
      return new GeminiAdapter(config.gemini);
    case 'codex':
      return new CodexAdapter(config.codex, new CodexCredentialStore(config.codex.authFile, config.codex.tokenUrl, config.codex.clientId));
    case 'fake':
      return new FakeAiAdapter();
  }
}

/**
 * Embeddings stay on Gemini (synthetic/demo data) or fake even when chat uses Codex: the Codex
 * backend has no confirmed embedding endpoint, and the index model must not change silently.
 */
export function createEmbeddingProvider(config: AiConfig, budget: AiBudget = new AiBudget(config.budget)): EmbeddingProvider | null {
  if (config.provider === 'fake') return new BudgetedEmbeddingProvider(new FakeAiAdapter(), budget);
  if (config.gemini.apiKey && config.gemini.embeddingModel) return new BudgetedEmbeddingProvider(new GeminiAdapter(config.gemini), budget);
  return null;
}

/** Redis when configured (shared by API + worker); in-memory only for local/test. */
export function createAiBudget(config: AiConfig): AiBudget {
  return new AiBudget(config.budget, config.redisUrl ? new RedisBudgetStore(config.redisUrl) : new MemoryBudgetStore());
}

@Module({
  providers: [
    { provide: AI_CONFIG, useFactory: () => readAiRuntimeConfig() },
    { provide: AI_PROVIDER, useFactory: createAiProvider, inject: [AI_CONFIG] },
    { provide: AiBudget, useFactory: createAiBudget, inject: [AI_CONFIG] },
    { provide: EMBEDDING_PROVIDER, useFactory: createEmbeddingProvider, inject: [AI_CONFIG, AiBudget] },
    { provide: ProviderGate, useFactory: () => new ProviderGate() },
    AiGateway,
  ],
  exports: [AiGateway, EMBEDDING_PROVIDER],
})
export class AiModule {}
