import { ChatError, type ChatStreamEvent } from '../types/chat.types';

/** Bounded wait even if a transport's pending next() fails to observe abort. */
export async function* abortableStream(events: AsyncIterable<ChatStreamEvent>, signal: AbortSignal): AsyncIterable<ChatStreamEvent> {
  const iterator = events[Symbol.asyncIterator]();
  let rejectAbort: ((error: Error) => void) | undefined;
  const aborted = new Promise<never>((_, reject) => { rejectAbort = reject; });
  // Mark handled before a synchronous abort can occur between iterations.
  void aborted.catch(() => {});
  const abort = () => rejectAbort?.(new ChatError('CANCELLED'));
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  try {
    while (true) {
      if (signal.aborted) throw new ChatError('CANCELLED');
      const event = await Promise.race([iterator.next(), aborted]);
      if (event.done) return;
      yield event.value;
    }
  } finally {
    signal.removeEventListener('abort', abort);
    // Do not await an uncooperative iterator during cancellation.
    try {
      if (iterator.return) void Promise.resolve(iterator.return()).catch(() => {});
    } catch { /* Transport cleanup cannot replace cancellation or a saved response. */ }
  }
}
