import type { AiProviderId } from '../ai/ai.types.js';

export const CHAT_CONFIG = Symbol('CHAT_CONFIG');

export interface ChatConfig {
  /**
   * Providers allowed to receive private (non-demo) chat content. Empty by default: Gemini Free
   * and other unpaid tiers must never receive private prompts or document context (BR-44, E-68),
   * even when the user ticked consent. The team opts in per environment with
   * CHAT_PRIVATE_DATA_PROVIDERS=codex after confirming the plan/terms for that provider.
   */
  privateDataProviders: readonly AiProviderId[];
}

const KNOWN: readonly AiProviderId[] = ['gemini', 'codex', 'fake'];

export function readChatConfig(env: NodeJS.ProcessEnv = process.env): ChatConfig {
  const raw = (env.CHAT_PRIVATE_DATA_PROVIDERS ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  for (const value of raw) {
    if (!KNOWN.includes(value as AiProviderId)) throw new Error(`CHAT_PRIVATE_DATA_PROVIDERS không hợp lệ: ${value}`);
  }
  if (raw.includes('fake') && env.NODE_ENV === 'production') throw new Error('CHAT_PRIVATE_DATA_PROVIDERS không được chứa fake ở production.');
  return { privateDataProviders: Object.freeze([...new Set(raw)] as AiProviderId[]) };
}
