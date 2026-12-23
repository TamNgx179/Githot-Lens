import { AiProviderError } from '../ai-provider.error.js';
import type { AiEvent, AiFinishReason, AiProvider, AiRequest } from '../ai.types.js';
import { parseSse } from '../stream/sse.js';
import { MAX_TOOL_CALLS_PER_RESPONSE, validateToolCall } from '../tool-calls.js';
import { bodyChunks, type FetchLike, genericStatusCode, networkError, readErrorBody, retryAfterMs, statusError } from './http-errors.js';

export interface GroqSettings {
  apiKey: string;
  model: string;
  baseUrl: string;
}

interface GroqToolDelta { index?: number; id?: string; function?: { name?: string; arguments?: string } }
interface GroqChunk {
  choices?: { delta?: { content?: string | null; tool_calls?: GroqToolDelta[] }; finish_reason?: string | null }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  x_groq?: { usage?: { prompt_tokens?: number; completion_tokens?: number } };
}

const MAX_TOOL_ARGUMENT_CHARS = 16 * 1024;

/**
 * Groq chat completions (OpenAI-compatible) over SSE. Optional backup provider (BR-44): chosen by
 * `AI_PROVIDER=groq` or by the gateway's opt-in fallback; chat only, Groq has no embedding here, so
 * RAG indexes never switch model. Tool arguments are buffered and validated once complete.
 */
export class GroqAdapter implements AiProvider {
  readonly id = 'groq' as const;
  readonly model: string;

  constructor(private readonly settings: GroqSettings, private readonly fetchFn: FetchLike = fetch) {
    this.model = settings.model;
  }

  async *stream(request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
    const body = {
      model: this.settings.model,
      stream: true,
      stream_options: { include_usage: true },
      messages: [{ role: 'system', content: request.instructions }, ...request.messages.map((m) => ({ role: m.role, content: m.text }))],
      ...(request.tools?.length ? {
        tools: request.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })),
      } : {}),
      ...(request.maxOutputTokens ? { max_completion_tokens: request.maxOutputTokens } : {}),
    };
    const response = await this.post(`${this.settings.baseUrl}/chat/completions`, body, signal);
    let finish: AiFinishReason = 'stop';
    let usage: { inputTokens?: number; outputTokens?: number } | undefined;
    const calls = new Map<number, { id?: string; name: string; args: string }>();
    for await (const message of parseSse(bodyChunks(response))) {
      if (message.data === '[DONE]') break;
      let chunk: GroqChunk;
      try { chunk = JSON.parse(message.data) as GroqChunk; } catch { throw new AiProviderError('INVALID_OUTPUT', this.id, 'Malformed stream chunk.'); }
      const choice = chunk.choices?.[0];
      if (choice?.delta?.content) yield { type: 'delta', text: choice.delta.content };
      for (const delta of choice?.delta?.tool_calls ?? []) {
        const index = delta.index ?? 0;
        const call = calls.get(index) ?? { name: '', args: '' };
        if (!calls.has(index)) {
          if (calls.size >= MAX_TOOL_CALLS_PER_RESPONSE) throw new AiProviderError('TOO_MANY_TOOL_CALLS', this.id, 'Too many tool calls.');
          calls.set(index, call);
        }
        if (delta.id) call.id = delta.id;
        if (delta.function?.name) call.name += delta.function.name;
        if (delta.function?.arguments) call.args += delta.function.arguments;
        if (call.args.length > MAX_TOOL_ARGUMENT_CHARS) throw new AiProviderError('INVALID_OUTPUT', this.id, 'Tool arguments too large.');
      }
      const reason = choice?.finish_reason;
      if (reason === 'content_filter') throw new AiProviderError('SAFETY_BLOCKED', this.id, 'Response blocked by provider safety.');
      if (reason === 'length') finish = 'length';
      else if (reason === 'tool_calls') finish = 'tool_calls';
      else if (reason && reason !== 'stop') finish = 'other';
      const reported = chunk.usage ?? chunk.x_groq?.usage;
      if (reported) usage = { inputTokens: reported.prompt_tokens, outputTokens: reported.completion_tokens };
    }
    let n = 0;
    for (const call of [...calls.entries()].sort(([a], [b]) => a - b).map(([, c]) => c)) {
      n++;
      const args = validateToolCall(this.id, request.tools, call.name, call.args);
      finish = 'tool_calls';
      yield { type: 'tool_call', callId: `${request.requestId}:tool:${n}`, name: call.name, arguments: args };
    }
    yield { type: 'complete', finishReason: finish, usage, model: this.model };
  }

  private async post(url: string, body: unknown, signal: AbortSignal): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.settings.apiKey}` },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw networkError(this.id, error, signal);
    }
    if (response.ok) return response;
    const header = retryAfterMs(response.headers.get('retry-after'));
    const json = await readErrorBody(response) as { error?: { code?: string; type?: string } } | undefined;
    const code = `${json?.error?.code ?? ''} ${json?.error?.type ?? ''}`;
    if (response.status === 429) {
      // Daily token/request caps report a long retry-after; we keep the hint instead of faking 60 s.
      throw statusError(this.id, 429, /per.?day|daily|quota/i.test(code) ? 'QUOTA_EXHAUSTED' : 'RATE_LIMITED', header);
    }
    if (response.status === 413) throw statusError(this.id, 413, 'INVALID_INPUT');
    throw statusError(this.id, response.status, genericStatusCode(response.status), header);
  }
}
