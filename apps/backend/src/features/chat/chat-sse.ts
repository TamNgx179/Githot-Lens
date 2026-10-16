import { once } from 'node:events';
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

/** Writes with backpressure; returns false once the client has gone away. */
export async function writeSse(response: SseResponse, envelope: ChatEnvelope): Promise<boolean> {
  if (response.destroyed || response.writableEnded) return false;
  if (response.write(formatSseFrame(envelope))) return true;
  await Promise.race([once(response as never, 'drain'), once(response as never, 'close')]);
  return !response.destroyed;
}
