import { isAbsolute } from 'node:path';
import type { AiProviderId } from './ai.types.js';
import type { CodexReasoningEffort } from './adapters/codex/codex.adapter.js';
import { type AiBudgetPolicy, readBudgetPolicy } from './ai-budget.js';

/** Timeouts from spec §2 Chat: first data 30 s, whole response 90 s, stream idle 20 s. */
export interface AiTimeouts {
  firstEventMs: number;
  totalMs: number;
  idleMs: number;
}

export interface AiConfig {
  provider: AiProviderId;
  timeouts: AiTimeouts;
  budget: AiBudgetPolicy;
  /** Shared budget counters; empty only for local/test (in-memory, single process). */
  redisUrl: string;
  gemini: { apiKey: string; model: string; embeddingModel: string; baseUrl: string };
  codex: { authFile: string; model: string; baseUrl: string; tokenUrl: string; clientId: string; reasoningEffort?: CodexReasoningEffort };
  groq: { apiKey: string; model: string; baseUrl: string; maxInputChars: number };
  /**
   * Opt-in backup (BR-44), only with per-request consent; null = never switch. `groq` backs up
   * gemini/codex; `gemini` backs up codex (same key as the embedding model, chat model GEMINI_MODEL).
   */
  fallbackProvider: 'groq' | 'gemini' | null;
}

export const DEFAULT_TIMEOUTS: AiTimeouts = { firstEventMs: 30_000, totalMs: 90_000, idleMs: 20_000 };

const PROVIDERS: readonly AiProviderId[] = ['gemini', 'codex', 'groq', 'fake'];
const REASONING_EFFORTS: readonly CodexReasoningEffort[] = ['minimal', 'low', 'medium', 'high'];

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
      ...(env.CODEX_REASONING_EFFORT ? { reasoningEffort: env.CODEX_REASONING_EFFORT.trim() as CodexReasoningEffort } : {}),
    },
    groq: {
      apiKey: env.GROQ_API_KEY || '',
      model: env.GROQ_MODEL || '',
      baseUrl: 'https://api.groq.com/openai/v1',
      maxInputChars: readPositive(env, 'GROQ_MAX_INPUT_CHARS', 24_000),
    },
    fallbackProvider: null,
  };
  const fallback = (env.AI_FALLBACK_PROVIDER || '').trim();
  if (fallback) {
    if (fallback !== 'groq' && fallback !== 'gemini') throw new Error('AI_FALLBACK_PROVIDER chỉ nhận groq hoặc gemini (hoặc để trống để tắt).');
    if (fallback === 'groq' && (provider === 'groq' || provider === 'fake')) throw new Error('AI_FALLBACK_PROVIDER=groq chỉ dùng khi provider chính là gemini/codex.');
    if (fallback === 'gemini' && provider !== 'codex') throw new Error('AI_FALLBACK_PROVIDER=gemini chỉ dùng khi provider chính là codex.');
    config.fallbackProvider = fallback;
  }
  if (env.NODE_ENV === 'production' && !config.redisUrl) throw new Error('Production cần REDIS_URL cho AI budget dùng chung.');
  if ((provider === 'gemini' || config.fallbackProvider === 'gemini') && (!config.gemini.apiKey || !config.gemini.model)) {
    throw new Error('Gemini cần GEMINI_API_KEY và GEMINI_MODEL.');
  }
  if ((provider === 'groq' || config.fallbackProvider === 'groq') && (!config.groq.apiKey || !config.groq.model)) {
    throw new Error('Groq cần GROQ_API_KEY và GROQ_MODEL.');
  }
  if (provider === 'codex') {
    if (!config.codex.model) throw new Error('AI_PROVIDER=codex cần CODEX_MODEL.');
    if (config.codex.reasoningEffort && !REASONING_EFFORTS.includes(config.codex.reasoningEffort)) {
      throw new Error(`CODEX_REASONING_EFFORT phải là ${REASONING_EFFORTS.join('/')} hoặc để trống.`);
    }
    if (!config.codex.authFile || !isAbsolute(config.codex.authFile)) {
      throw new Error('AI_PROVIDER=codex cần CODEX_AUTH_FILE là đường dẫn tuyệt đối ngoài repo.');
    }
  }
  return config;
}

function readPositive(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} phải là số nguyên > 0.`);
  return value;
}
