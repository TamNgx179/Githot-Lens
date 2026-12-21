import type { ChatRagSelection } from '../features/chat/types/chat.types';
import type { RagIndexService } from '../features/documents/services/rag-index-service';

function interruptible<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => { cleanup(); reject(new Error('CANCELLED')); };
    const cleanup = () => signal.removeEventListener('abort', abort);
    if (signal.aborted) { reject(new Error('CANCELLED')); return; }
    signal.addEventListener('abort', abort, { once: true });
    operation.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
  });
}

/** Poll only an accepted index. Never uploads, resubmits, changes pages or grants consent. */
export async function waitForChatDocument(
  rag: Pick<RagIndexService, 'refresh' | 'canAsk'>, selection: ChatRagSelection,
  signal: AbortSignal, current: () => boolean,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 1500)),
): Promise<boolean> {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (signal.aborted || !current()) return false;
    if (await interruptible(rag.canAsk(selection.documentId, selection.version, selection.pages), signal)) return current() && !signal.aborted;
    const state = await interruptible(rag.refresh(selection.documentId), signal);
    if (signal.aborted || !current()) return false;
    if (['failed', 'stale', 'cleanup_pending', 'not_indexed'].includes(state.phase)) throw new Error('DOCUMENT_NOT_READY');
    if (await interruptible(rag.canAsk(selection.documentId, selection.version, selection.pages), signal)) return current() && !signal.aborted;
    if (attempt < 39) await interruptible(pause(), signal);
  }
  throw new Error('DOCUMENT_PREPARATION_TIMEOUT');
}
