import { isAbsolute } from 'node:path';
import type { AiProviderId } from './ai.types.js';
import { type AiBudgetPolicy, readBudgetPolicy } from './ai-budget.js';

/** Timeouts from spec §2 Chat: first data 30 s, whole response 90 s, stream idle 20 s. */
export interface AiTimeouts {
  firstEventMs: number;
  totalMs: number;
  idleMs: number;
}

export interface AiConfig {
  /** Root can keep Auth/Calendar/local features running when AI was never configured. */
  enabled?: boolean;
  provider: AiProviderId;
  timeouts: AiTimeouts;
  budget: AiBudgetPolicy;
  /** Shared budget counters; empty only for local/test (in-memory, single process). */
  redisUrl: string;
  gemini: { apiKey: string; model: string; embeddingModel: string; baseUrl: string };
  codex: { authFile: string; model: string; baseUrl: string; tokenUrl: string; clientId: string };
}

export const DEFAULT_TIMEOUTS: AiTimeouts = { firstEventMs: 30_000, totalMs: 90_000, idleMs: 20_000 };

const PROVIDERS: readonly AiProviderId[] = ['gemini', 'codex', 'fake'];

export function readAiRuntimeConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  if (!env.AI_PROVIDER && (!env.GEMINI_API_KEY || !env.GEMINI_MODEL)) {
    // Validate all budgets/Redis settings normally. The sentinel is never passed to an adapter.
    const config = readAiConfig({ ...env, GEMINI_API_KEY: 'unconfigured', GEMINI_MODEL: 'unconfigured' });
    return { ...config, enabled: false, gemini: { ...config.gemini, apiKey: '', model: '' } };
  }
  return readAiConfig(env);
}

/**
 * Reads AI settings from env. Unknown provider or missing credential/model fails closed at
 * startup instead of silently falling back to another provider.
 */
export function readAiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const provider = (env.AI_PROVIDER || 'gemini').trim() as AiProviderId;
  if (!PROVIDERS.includes(provider)) throw new Error(`AI_PROVIDER phải là ${PROVIDERS.join('/')}.`);
  if (provider === 'fake' && env.NODE_ENV === 'production') throw new Error('AI_PROVIDER=fake không được dùng ở production.');
  const config: AiConfig = {
    provider,
    timeouts: DEFAULT_TIMEOUTS,
    budget: readBudgetPolicy(env),
    redisUrl: env.REDIS_URL || '',
    gemini: {
      apiKey: env.GEMINI_API_KEY || '',
      model: env.GEMINI_MODEL || '',
      embeddingModel: env.GEMINI_EMBEDDING_MODEL || '',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    },
    codex: {
      authFile: env.CODEX_AUTH_FILE || '',
      model: env.CODEX_MODEL || '',
      baseUrl: 'https://chatgpt.com/backend-api/codex',
      tokenUrl: 'https://auth.openai.com/oauth/token',
      // Public OAuth client of the Codex CLI, same one Hermes Agent uses for refresh.
      clientId: 'app_EMoamEEZ73f0CkXaXp7hrann',
    },
  };
  if (env.NODE_ENV === 'production' && !config.redisUrl) throw new Error('Production cần REDIS_URL cho AI budget dùng chung.');
  if (provider === 'gemini' && (!config.gemini.apiKey || !config.gemini.model)) {
    throw new Error('AI_PROVIDER=gemini cần GEMINI_API_KEY và GEMINI_MODEL.');
  }
  if (provider === 'codex') {
    if (!config.codex.model) throw new Error('AI_PROVIDER=codex cần CODEX_MODEL.');
    if (!config.codex.authFile || !isAbsolute(config.codex.authFile)) {
      throw new Error('AI_PROVIDER=codex cần CODEX_AUTH_FILE là đường dẫn tuyệt đối ngoài repo.');
    }
  }
  return config;
}
