import { createHash } from 'node:crypto';
import type { AiEvent, AiProvider, AiRequest, EmbeddingProvider } from '../ai.types.js';

/**
 * Deterministic provider for tests and offline development (contract v1 fake).
 * Echoes the last user message in small deltas; never calls the network. Blocked in production.
 */
export class FakeAiAdapter implements AiProvider, EmbeddingProvider {
  readonly id = 'fake' as const;
  readonly model = 'fake-1';

  async *stream(request: AiRequest, signal: AbortSignal): AsyncGenerator<AiEvent> {
    const last = [...request.messages].reverse().find((m) => m.role === 'user')?.text ?? '';
    const reply = `Fake reply: ${last}`;
    for (let i = 0; i < reply.length; i += 16) {
      if (signal.aborted) return;
      yield { type: 'delta', text: reply.slice(i, i + 16) };
    }
    yield { type: 'complete', finishReason: 'stop', model: this.model, usage: { inputTokens: last.length, outputTokens: reply.length } };
  }

  /** Bag-of-words hashing into 64 dims: stable, cheap, good enough for retrieval tests. */
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((text) => {
      const vector = new Array<number>(64).fill(0);
      for (const word of text.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
        const index = createHash('sha256').update(word).digest().readUInt16BE(0) % 64;
        vector[index] += 1;
      }
      return vector;
    });
  }
}
