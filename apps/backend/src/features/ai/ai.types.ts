/**
 * AiProvider contract v1 (owner: Phát). Chat/worker callers depend on this file only,
 * never on a concrete adapter; the provider is chosen by server config (AI_PROVIDER).
 */
export const AI_PROVIDER = Symbol('AI_PROVIDER');

export type AiProviderId = 'gemini' | 'codex' | 'groq' | 'fake';

export interface AiMessage {
  role: 'user' | 'assistant';
  text: string;
}

export type AiToolValueSchema = { type: 'string' | 'number' | 'integer' | 'boolean' | 'object' | 'array'; description?: string; enum?: string[]; maxLength?: number;
  properties?: Record<string, AiToolValueSchema>; required?: string[]; items?: AiToolValueSchema };

/** JSON-schema subset accepted for tool parameters; validated again on every proposed call. */
export interface AiToolParameterSchema {
  type: 'object';
  properties: Record<string, AiToolValueSchema>;
  required?: string[];
}

export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: AiToolParameterSchema;
  /** Server-only repair of optional arguments before validation. Must be idempotent; never sent to a provider. */
  normalizeArguments?: (args: Record<string, unknown>) => Record<string, unknown>;
}

export interface AiRequest {
  /** Stable id from the caller (chat turn / job execution); used for tracing, never for dedup by the provider. */
  requestId: string;
  /** Lens owner for the per-user budget; server-derived from the session, never from client payload. */
  ownerId?: string;
  /** Server-owned system prompt; user/document text must never be placed here. */
  instructions: string;
  messages: AiMessage[];
  tools?: AiToolDefinition[];
  maxOutputTokens?: number;
  /**
   * Providers the user consented to for exactly this payload (BR-44). The gateway may switch to the
   * configured backup provider only if it is listed here; omitted means primary provider only.
   */
  consentedProviders?: AiProviderId[];
}

export interface AiUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export type AiFinishReason = 'stop' | 'length' | 'tool_calls' | 'safety' | 'other';

export type AiEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool_call'; callId: string; name: string; arguments: Record<string, unknown> }
  | { type: 'complete'; finishReason: AiFinishReason; usage?: AiUsage; model: string };

export interface AiProvider {
  readonly id: AiProviderId;
  readonly model: string;
  /** Streams normalized events; must end with exactly one `complete` or throw AiProviderError. */
  stream(request: AiRequest, signal: AbortSignal): AsyncIterable<AiEvent>;
}

export interface EmbeddingProvider {
  readonly id: AiProviderId;
  /** Model/version recorded with every vector; changing it means a new index, never a silent swap. */
  readonly model: string;
  embed(texts: string[], purpose: 'document' | 'query', signal: AbortSignal): Promise<number[][]>;
}
