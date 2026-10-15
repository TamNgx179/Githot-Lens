import { Module } from '@nestjs/common';
import { AI_PROVIDER, type AiProvider, type EmbeddingProvider } from './ai.types.js';
import { AI_CONFIG, EMBEDDING_PROVIDER } from './ai.tokens.js';
import { type AiConfig, readAiConfig } from './ai.config.js';
import { AiGateway } from './ai-gateway.service.js';
import { ProviderGate } from './provider-gate.js';
import { FakeAiAdapter } from './adapters/fake.adapter.js';
import { GeminiAdapter } from './adapters/gemini.adapter.js';
import { CodexAdapter } from './adapters/codex/codex.adapter.js';
import { CodexCredentialStore } from './adapters/codex/codex-credentials.js';

/** Builds the chat provider selected by AI_PROVIDER; no runtime fallback to another provider. */
export function createAiProvider(config: AiConfig): AiProvider {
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
export function createEmbeddingProvider(config: AiConfig): EmbeddingProvider | null {
  if (config.provider === 'fake') return new FakeAiAdapter();
  if (config.gemini.apiKey && config.gemini.embeddingModel) return new GeminiAdapter(config.gemini);
  return null;
}

@Module({
  providers: [
    { provide: AI_CONFIG, useFactory: () => readAiConfig() },
    { provide: AI_PROVIDER, useFactory: createAiProvider, inject: [AI_CONFIG] },
    { provide: EMBEDDING_PROVIDER, useFactory: createEmbeddingProvider, inject: [AI_CONFIG] },
    { provide: ProviderGate, useFactory: () => new ProviderGate() },
    AiGateway,
  ],
  exports: [AiGateway, EMBEDDING_PROVIDER],
})
export class AiModule {}
