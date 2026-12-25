import { DocumentError, type DocumentPage } from '../types/document.types';
import type { ProcessingPolicy } from './device-policy';
import type { NativeDocumentSource } from './document-processor';
import { nativeErrorCode, type LensDocumentsBinding } from './native-binding';

export interface NativeSourceOptions {
  binding: LensDocumentsBinding | null;
  /** content:// or file:// URI from the system picker; never a remote URL. */
  uri: string;
  createTaskId(): string;
}

const TASK_ID = /^[A-Za-z0-9_-]{8,80}$/;
/** Matches the processor's text budget so a hostile page cannot flood local storage before validation. */
const MAX_PAGE_TEXT = 50_000;

function fail(error: unknown): never {
  if (error instanceof DocumentError) throw error;
  throw new DocumentError(nativeErrorCode(error));
}

/** Rejects the native call promptly on abort and asks native to stop at its next checkpoint. */
async function withAbort<T>(binding: LensDocumentsBinding, taskId: string, signal: AbortSignal, call: () => Promise<T>): Promise<T> {
  if (signal.aborted) throw new DocumentError('CANCELLED');
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      try { binding.cancel(taskId); } catch { /* Native already gone; release() still runs. */ }
      reject(new DocumentError('CANCELLED'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  const pending = call();
  // A late native rejection after abort must not surface as an unhandled rejection.
  pending.catch(() => undefined);
  try {
    return await Promise.race([pending, aborted]);
  } catch (error) {
    fail(error);
  } finally {
    signal.removeEventListener('abort', onAbort!);
  }
}

/**
 * NativeDocumentSource backed by the Kotlin module. Native copies the picked file into private
 * cache during inspect(), so the checksum covers exactly the bytes later read or OCR'd.
 */
export function createNativeDocumentSource(options: NativeSourceOptions): NativeDocumentSource {
  const binding = options.binding;
  if (!binding) throw new DocumentError('NATIVE_UNAVAILABLE');
  if (!/^(content|file):\/\//.test(options.uri) || options.uri.length > 4096) throw new DocumentError('INVALID_URI');
  const taskId = options.createTaskId();
  if (!TASK_ID.test(taskId)) throw new DocumentError('INVALID_TASK');
  let inspected: { kind: 'pdf' | 'image'; pageCount: number } | null = null;
  let released = false;

  return {
    async inspect(signal) {
      if (released) throw new DocumentError('SOURCE_RELEASED');
      const raw = await withAbort(binding, taskId, signal, () => binding.inspect(options.uri, taskId));
      if (!raw || typeof raw !== 'object') throw new DocumentError('EXTRACTION_FAILED');
      const value = raw as Record<string, unknown>;
      if ((value.kind !== 'pdf' && value.kind !== 'image') || !Number.isSafeInteger(value.sizeBytes) ||
        !Number.isInteger(value.pageCount) || typeof value.checksum !== 'string') throw new DocumentError('EXTRACTION_FAILED');
      inspected = { kind: value.kind, pageCount: value.pageCount as number };
      return { kind: value.kind, sizeBytes: value.sizeBytes as number, pageCount: value.pageCount as number, checksum: value.checksum };
    },

    async extractPage(page: number, policy: ProcessingPolicy, signal: AbortSignal): Promise<DocumentPage> {
      if (released) throw new DocumentError('SOURCE_RELEASED');
      if (!inspected) throw new DocumentError('SOURCE_NOT_INSPECTED');
      if (!Number.isInteger(page) || page < 1 || page > inspected.pageCount) throw new DocumentError('INVALID_PAGE');
      // A paused policy means stop, never "extract slowly".
      if (policy.mode === 'paused') throw new DocumentError('DEVICE_PAUSED');
      // A photo is decoded in halves, so a smaller limit could cost it far more detail than a PDF page.
      const pixels = inspected.kind === 'pdf' ? policy.maxPixelsPerPdfPage : policy.maxPixelsPerPage;
      const raw = await withAbort(binding, taskId, signal, () => binding.extractPage(taskId, page, policy.ocrMaxLongEdge, pixels));
      if (!raw || typeof raw !== 'object') throw new DocumentError('EXTRACTION_FAILED');
      const value = raw as Record<string, unknown>;
      if (value.page !== page || typeof value.text !== 'string' ||
        (value.method !== 'ocr' && !(inspected.kind === 'pdf' && value.method === 'text'))) throw new DocumentError('EXTRACTION_FAILED');
      if (value.text.length > MAX_PAGE_TEXT) throw new DocumentError('TEXT_TOO_LONG');
      return { page, text: value.text, method: value.method as 'text' | 'ocr' };
    },

    async release() {
      if (released) return;
      released = true;
      try { await binding.release(taskId); }
      catch { throw new DocumentError('RESOURCE_RELEASE_FAILED'); }
    },
  };
}
