import { AiProviderError, type AiErrorCode } from '../../ai-provider.error.js';
import type { AiEvent, AiFinishReason, AiProvider, AiRequest } from '../../ai.types.js';
import { parseSse } from '../../stream/sse.js';
import { MAX_TOOL_CALLS_PER_RESPONSE, validateToolCall } from '../../tool-calls.js';
import { bodyChunks, type FetchLike, genericStatusCode, networkError, readErrorBody, retryAfterMs, statusError } from '../http-errors.js';
import type { CodexAccess, CodexCredentialStore } from './codex-credentials.js';

export type CodexReasoningEffort = 'minimal' | 'low' | 'medium' | 'high';

export interface CodexSettings {
  model: string;
  baseUrl: string;
  /** Omitted = the model's default effort. */
  reasoningEffort?: CodexReasoningEffort;
}

interface CodexStreamEvent {
  type?: string;
  delta?: string;
  item?: { type?: string; name?: string; arguments?: string; call_id?: string };
  response?: {
    usage?: { input_tokens?: number; output_tokens?: number };
    incomplete_details?: { reason?: string };
    error?: { code?: string; type?: string };
  };
  code?: string;
}

/**
 * GPT via the Codex backend, the way Hermes Agent's `openai-codex` provider does it:
 * ChatGPT OAuth token from a `codex login` credential file, Responses API with streaming,
 * usage counted against the team's ChatGPT plan. Demo-server only (AI_PROVIDER=codex);
 * no Codex agent/shell/sandbox runs here, tool calls go through the Lens allowlist (BR-46).
 */
export class CodexAdapter implements AiProvider {
  readonly id = 'codex' as const;
  readonly model: string;

  constructor(
    private readonly settings: CodexSettings,
    private readonly credentials: CodexCredentialStore,
    private readonly fetchFn: FetchLike = fetch,
  ) {
    this.model = settings.model;
  }

  async *stream(request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
    const body = JSON.stringify({
      model: this.settings.model,
      instructions: request.instructions,
      input: request.messages.map((m) => ({
        type: 'message',
        role: m.role,
        content: [{ type: m.role === 'user' ? 'input_text' : 'output_text', text: m.text }],
      })),
      ...(request.tools?.length ? {
        tools: request.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false })),
        tool_choice: 'auto',
        parallel_tool_calls: true,
      } : {}),
      ...(this.settings.reasoningEffort ? { reasoning: { effort: this.settings.reasoningEffort } } : {}),
      // The Codex backend rejects max_output_tokens (Hermes omits it too); Lens caps by timeout/budget.
      store: false,
      stream: true,
    });
    let response = await this.post(body, await this.credentials.access(), request.requestId, signal);
    if (response.status === 401) {
      // Expired/rotated token: refresh once before any data was sent, never in a loop.
      await response.body?.cancel().catch(() => undefined);
      response = await this.post(body, await this.credentials.refresh(), request.requestId, signal);
    }
    if (!response.ok) throw await this.httpError(response);

    let toolCalls = 0;
    let finish: AiFinishReason = 'stop';
    for await (const message of parseSse(bodyChunks(response))) {
      if (message.data === '[DONE]') break;
      let event: CodexStreamEvent;
      try { event = JSON.parse(message.data) as CodexStreamEvent; } catch { throw new AiProviderError('INVALID_OUTPUT', this.id, 'Malformed stream event.'); }
      switch (event.type ?? message.event) {
        case 'response.output_text.delta':
          if (event.delta) yield { type: 'delta', text: event.delta };
          break;
        case 'response.output_item.done':
          if (event.item?.type === 'function_call') {
            if (++toolCalls > MAX_TOOL_CALLS_PER_RESPONSE) throw new AiProviderError('TOO_MANY_TOOL_CALLS', this.id, 'Too many tool calls.');
            const name = event.item.name ?? '';
            const args = validateToolCall(this.id, request.tools, name, event.item.arguments ?? '');
            finish = 'tool_calls';
            yield { type: 'tool_call', callId: event.item.call_id || `${request.requestId}:tool:${toolCalls}`, name, arguments: args };
          }
          break;
        case 'response.completed': {
          const usage = event.response?.usage;
          yield { type: 'complete', finishReason: finish, model: this.model, usage: usage ? { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens } : undefined };
          return;
        }
        case 'response.incomplete': {
          const reason = event.response?.incomplete_details?.reason;
          if (reason === 'content_filter') throw new AiProviderError('SAFETY_BLOCKED', this.id, 'Response blocked by provider safety.');
          yield { type: 'complete', finishReason: reason === 'max_output_tokens' ? 'length' : 'other', model: this.model };
          return;
        }
        case 'response.failed':
        case 'error':
          throw this.streamError(event.response?.error?.code ?? event.response?.error?.type ?? event.code);
        default:
          break; // reasoning/summary/bookkeeping events are not forwarded to clients
      }
    }
    throw new AiProviderError('UNAVAILABLE', this.id, 'Stream ended without response.completed.');
  }

  private async post(body: string, access: CodexAccess, requestId: string, signal: AbortSignal): Promise<Response> {
    try {
      return await this.fetchFn(`${this.settings.baseUrl}/responses`, {
        method: 'POST',
        signal,
        headers: {
          authorization: `Bearer ${access.accessToken}`,
          'content-type': 'application/json',
          accept: 'text/event-stream',
          // Third-party harnesses identify themselves to the official endpoint (as Hermes does).
          originator: 'githot-lens',
          'user-agent': 'GithotLens/0.1.0',
          'x-client-request-id': requestId,
          ...(access.accountId ? { 'ChatGPT-Account-ID': access.accountId } : {}),
          ...(access.residency ? { 'x-openai-internal-codex-residency': access.residency } : {}),
        },
        body,
      });
    } catch (error) {
      throw networkError(this.id, error, signal);
    }
  }

  private async httpError(response: Response): Promise<AiProviderError> {
    const header = retryAfterMs(response.headers.get('retry-after'));
    const json = await readErrorBody(response) as { error?: { code?: string; type?: string; resets_in_seconds?: number }; detail?: unknown } | undefined;
    const code = `${json?.error?.code ?? ''} ${json?.error?.type ?? ''}`;
    if (response.status === 429) {
      // Plan usage limit (5-hour/weekly window): pause until the reset, never retry in a loop (E-69).
      if (/usage_limit|quota|subscription_sharing/i.test(code)) {
        const resets = json?.error?.resets_in_seconds;
        return statusError(this.id, 429, 'QUOTA_EXHAUSTED', typeof resets === 'number' ? resets * 1000 : header);
      }
      return statusError(this.id, 429, 'RATE_LIMITED', header);
    }
    if (response.status === 401) return statusError(this.id, 401, 'AUTH_REQUIRED');
    if (response.status === 403) return statusError(this.id, 403, 'NOT_ELIGIBLE');
    if (response.status === 404) return statusError(this.id, 404, 'NOT_CONFIGURED'); // unknown model for this plan
    return statusError(this.id, response.status, genericStatusCode(response.status), header);
  }

  private streamError(code: string | undefined): AiProviderError {
    const mapped: AiErrorCode = !code ? 'UNAVAILABLE'
      : /usage_limit|quota/i.test(code) ? 'QUOTA_EXHAUSTED'
      : /rate_limit/i.test(code) ? 'RATE_LIMITED'
      : /content_filter|safety|policy/i.test(code) ? 'SAFETY_BLOCKED'
      : /context_length|invalid/i.test(code) ? 'INVALID_INPUT'
      : 'UNAVAILABLE';
    return new AiProviderError(mapped, this.id, `Codex stream failed (${code ?? 'unknown'}).`);
  }
}
