import { Controller, DynamicModule, Get, Inject, Module, Optional, ServiceUnavailableException, UseGuards } from '@nestjs/common';
import { AiModule } from './features/ai/ai.module.js';
import { AiGateway } from './features/ai/ai-gateway.service.js';
import { EMBEDDING_PROVIDER } from './features/ai/ai.tokens.js';
import type { EmbeddingProvider } from './features/ai/ai.types.js';
import { SecurityModule } from './features/auth/security/security.module.js';
import { AccessTokenGuard } from './features/rbac/guards/access-token.guard.js';
import { ChatController } from './features/chat/chat.controller.js';
import { ChatService } from './features/chat/chat.service.js';
import { ChatAdmission } from './features/chat/chat-admission.js';
import { CHAT_CONFIG, readChatConfig } from './features/chat/chat.config.js';
import { CHAT_RAG_RETRIEVER, CHAT_TOOLS } from './features/chat/chat.ports.js';
import { CALENDAR_DRAFT_TOOL } from './features/chat/chat-tools.js';
import { RagModule, RagIndexRepository } from './features/rag/rag.module.js';
import { RagRetriever } from './features/rag/rag-retriever.js';
import { CalendarModule } from './features/calendar/calendar.module.js';
import { CalendarQuota } from './features/calendar/calendar.quota.js';
import { FeatureFlagsService } from './features/feature-flags/services/feature-flags.service.js';
import type { FlagKey } from './features/feature-flags/flag-catalog.js';

/** Composition only: feature implementations remain owned by Thanh/Phát. */
@Controller('integrations/features')
@UseGuards(AccessTokenGuard)
export class FeatureCapabilitiesController {
  constructor(@Optional() private readonly ai?: AiGateway, @Optional() @Inject(EMBEDDING_PROVIDER) private readonly embedding?: EmbeddingProvider,
    @Optional() private readonly quota?: CalendarQuota, @Optional() private readonly flags?: FeatureFlagsService) {}
  @Get('worker') async workerHealth() {
    try {
      const redis = await this.quota?.connect();
      if (!redis) return { ready: false };
      const [owner, raw] = await redis.mget('lens-worker:singleton', 'lens-worker:health');
      const data = raw ? JSON.parse(raw) : null;
      return { ready: !!owner && data?.owner === owner && data.running === true && Number.isFinite(data.at) && Date.now() - data.at < 30_000 && data.maintenanceAgeMs < 120_000 };
    } catch { return { ready: false }; }
  }
  @Get() async read() {
    const provider = this.ai?.providerInfo;
    // Admin kill switches (Phát) can only narrow env-configured capabilities; unknown/stale flags read as off.
    const flags = this.flags ? await this.flags.snapshot() : null;
    const on = (key: FlagKey) => flags ? flags[key] : true;
    return { version: 1, chat: Boolean(provider && process.env.LENS_CHAT_ENABLED === 'true' && on('chat')), provider: provider ? { id: provider.id, model: provider.model, blocked: provider.blocked } : null,
      privateChat: Boolean(provider && readChatConfig().privateDataProviders.includes(provider.id)),
      ragIndex: Boolean(this.embedding && process.env.LENS_RAG_INDEX_ENABLED === 'true' && on('ragIndex') && on('cloudJobs')),
      ragAnswer: Boolean(this.embedding && process.env.LENS_RAG_INDEX_ENABLED === 'true' && process.env.LENS_RAG_ANSWERING_ENABLED === 'true' && on('ragAnswer')),
      calendarDraft: Boolean(provider && process.env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true' && !provider.blocked && ['gemini', 'codex', 'groq'].includes(provider.id) && on('calendarDraft') && on('cloudJobs')),
      ragDataClass: 'demo', disclosureVersion: 'integration-v1' };
  }
}
@Module({})
export class FeatureIntegrationModule {
  static register(enabled = process.env.LENS_CHAT_ENABLED === 'true'): DynamicModule {
    const aiEnabled = enabled || process.env.LENS_RAG_INDEX_ENABLED === 'true' || process.env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true';
    return { module: FeatureIntegrationModule, imports: [SecurityModule, CalendarModule, ...(aiEnabled ? [AiModule, RagModule] : [])],
      controllers: [FeatureCapabilitiesController, ...(enabled ? [ChatController] : [])], providers: [AccessTokenGuard, ...(enabled ? [
        { provide: CHAT_CONFIG, useFactory: () => readChatConfig() },
        { provide: ChatAdmission, useFactory: () => new ChatAdmission() },
        { provide: CHAT_TOOLS, useValue: [CALENDAR_DRAFT_TOOL] },
        { provide: CHAT_RAG_RETRIEVER, inject: [RagIndexRepository, EMBEDDING_PROVIDER, { token: FeatureFlagsService, optional: true }],
          useFactory: (store: RagIndexRepository, embedder: EmbeddingProvider | null, flags?: FeatureFlagsService) => ({
          retrieve: async (query: Parameters<RagRetriever['retrieve']>[0], signal: AbortSignal) => {
            if (!embedder || process.env.LENS_RAG_INDEX_ENABLED !== 'true' || process.env.LENS_RAG_ANSWERING_ENABLED !== 'true' ||
              (flags && !await flags.isEnabled('ragAnswer'))) throw new ServiceUnavailableException({ code: 'RAG_UNAVAILABLE' });
            return new RagRetriever(store, embedder).retrieve(query, signal);
          },
        }) }, ChatService,
      ] : [])] };
  }
}
