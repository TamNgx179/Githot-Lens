import { Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { AI_PROVIDER, type AiProvider, type EmbeddingProvider } from './ai.types.js';
import { AI_CONFIG, AI_FALLBACK_PROVIDER, EMBEDDING_PROVIDER } from './ai.tokens.js';
import { type AiConfig, readAiConfig } from './ai.config.js';
import { AiGateway } from './ai-gateway.service.js';
import { AiBudget, BudgetedEmbeddingProvider, MemoryBudgetStore, RedisBudgetStore } from './ai-budget.js';
import { ProviderGate, RedisGateStore } from './provider-gate.js';
import { AiUsageMeter, MemoryUsageStore, RedisUsageStore } from './ai-usage.js';
import { FakeAiAdapter } from './adapters/fake.adapter.js';
import { GeminiAdapter } from './adapters/gemini.adapter.js';
import { GroqAdapter } from './adapters/groq.adapter.js';
import { CodexAdapter } from './adapters/codex/codex.adapter.js';
import { CodexCredentialStore } from './adapters/codex/codex-credentials.js';

/** Builds the chat provider selected by AI_PROVIDER; no runtime fallback to another provider. */
export function createAiProvider(config: AiConfig): AiProvider {
  switch (config.provider) {
    case 'gemini':
      return new GeminiAdapter(config.gemini);
    case 'codex':
      return new CodexAdapter(config.codex, new CodexCredentialStore(config.codex.authFile, config.codex.tokenUrl, config.codex.clientId));
    case 'groq':
      return new GroqAdapter(config.groq);
    case 'fake':
      return new FakeAiAdapter();
  }
}

/** Backup chat provider, only when AI_FALLBACK_PROVIDER is set; the gateway still needs per-request consent. */
export function createFallbackProvider(config: AiConfig): AiProvider | null {
  if (config.fallbackProvider === 'gemini') return new GeminiAdapter(config.gemini);
  return config.fallbackProvider === 'groq' ? new GroqAdapter(config.groq) : null;
}

/**
 * Embeddings stay on Gemini (synthetic/demo data) or fake even when chat uses Codex: the Codex
 * backend has no confirmed embedding endpoint, and the index model must not change silently.
 */
export function createEmbeddingProvider(config: AiConfig, budget: AiBudget = new AiBudget(config.budget), gate?: ProviderGate,
  usage?: AiUsageMeter): EmbeddingProvider | null {
  if (config.provider === 'fake') return new BudgetedEmbeddingProvider(new FakeAiAdapter(), budget, 100, gate, usage);
  // `model` must name the embedding model: it is stored with every index and checked on retrieval.
  if (config.gemini.apiKey && config.gemini.embeddingModel) {
    return new BudgetedEmbeddingProvider(new GeminiAdapter({ ...config.gemini, model: config.gemini.embeddingModel }), budget, 100, gate, usage);
  }
  return null;
}

/** Redis when configured (shared by API + worker); in-memory only for local/test. */
export function createAiBudget(config: AiConfig): AiBudget {
  return new AiBudget(config.budget, config.redisUrl ? new RedisBudgetStore(config.redisUrl) : new MemoryBudgetStore());
}

/** Usage counters shared by API + worker through Redis; in-memory only for local/test. */
export function createUsageMeter(config: AiConfig): AiUsageMeter {
  return new AiUsageMeter(config.redisUrl ? new RedisUsageStore(config.redisUrl) : new MemoryUsageStore());
}

/** Redis when configured so API and worker share one cooldown/quota state; in-memory only for local/test. */
export function createProviderGate(config: AiConfig): ProviderGate {
  return new ProviderGate(Date.now, Math.random, config.redisUrl ? new RedisGateStore(config.redisUrl) : undefined);
}

@Injectable()
class ProviderGateLifecycle implements OnModuleDestroy {
  constructor(private readonly gate: ProviderGate) {}
  onModuleDestroy() { this.gate.disconnect(); }
}

@Module({
  providers: [
    { provide: AI_CONFIG, useFactory: () => readAiConfig() },
    { provide: AI_PROVIDER, useFactory: createAiProvider, inject: [AI_CONFIG] },
    { provide: AI_FALLBACK_PROVIDER, useFactory: createFallbackProvider, inject: [AI_CONFIG] },
    { provide: AiBudget, useFactory: createAiBudget, inject: [AI_CONFIG] },
    { provide: ProviderGate, useFactory: createProviderGate, inject: [AI_CONFIG] },
    { provide: AiUsageMeter, useFactory: createUsageMeter, inject: [AI_CONFIG] },
    { provide: EMBEDDING_PROVIDER, useFactory: createEmbeddingProvider, inject: [AI_CONFIG, AiBudget, ProviderGate, AiUsageMeter] },
    ProviderGateLifecycle,
    AiGateway,
  ],
  exports: [AiGateway, EMBEDDING_PROVIDER],
})
export class AiModule {}
