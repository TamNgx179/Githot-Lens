import type { ChatEnvelope } from './chat.contract.js';

/** One SSE frame. JSON never contains raw newlines, so a single `data:` line is always valid. */
export function formatSseFrame(envelope: ChatEnvelope): string {
  return `event: ${envelope.type}\nid: ${envelope.seq}\ndata: ${JSON.stringify(envelope)}\n\n`;
}

export interface SseResponse {
  status(code: number): unknown;
  setHeader(name: string, value: string): unknown;
  flushHeaders(): void;
  write(chunk: string): boolean;
  end(): void;
  readonly writableEnded: boolean;
  readonly destroyed: boolean;
  on(event: 'close' | 'drain', listener: () => void): unknown;
  once(event: 'close' | 'drain', listener: () => void): unknown;
  off(event: 'close' | 'drain', listener: () => void): unknown;
}

export function startSse(response: SseResponse): void {
  response.status(200);
  response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('Connection', 'keep-alive');
  // Reverse proxies (nginx) must not buffer the stream into one late chunk.
  response.setHeader('X-Accel-Buffering', 'no');
  response.flushHeaders();
}

/** A client that stops reading for this long releases its chat slot (matches the stream idle limit). */
export const SSE_DRAIN_TIMEOUT_MS = 20_000;

/**
 * Writes with backpressure; returns false once the client has gone away or stalls past
 * `drainTimeoutMs`. Both wait listeners are removed whichever side wins, so a long answer to a
 * slow reader does not accumulate `close` listeners, and a socket error ends the stream quietly
 * instead of throwing after headers were sent.
 */
export async function writeSse(response: SseResponse, envelope: ChatEnvelope, drainTimeoutMs = SSE_DRAIN_TIMEOUT_MS): Promise<boolean> {
  if (response.destroyed || response.writableEnded) return false;
  if (response.write(formatSseFrame(envelope))) return true;
  const outcome = await new Promise<'drain' | 'close' | 'timeout'>((resolve) => {
    const finish = (value: 'drain' | 'close' | 'timeout') => {
      clearTimeout(timer);
      response.off('drain', onDrain);
      response.off('close', onClose);
      resolve(value);
    };
    const onDrain = () => finish('drain');
    const onClose = () => finish('close');
    const timer = setTimeout(() => finish('timeout'), drainTimeoutMs);
    response.once('drain', onDrain);
    response.once('close', onClose);
  });
  if (outcome === 'timeout') {
    response.end();
    return false;
  }
  return outcome === 'drain' && !response.destroyed;
}
