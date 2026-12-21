import { DocumentError, requireDocumentSession, type DocumentSession, type LocalDocument } from '../types/document.types';
import { validateAttachments } from './attachment-validation';
import type { NativeDocumentSource } from './document-processor';

/** What the system picker reported; only a precheck; native inspect() verifies real bytes/pages. */
export interface PickedFile {
  id: string;
  name: string;
  uri: string;
  kind: 'pdf' | 'image';
  sizeBytes: number | null;
  pdfPages?: number | null;
}

export type ImportItemStatus = 'waiting' | 'processing' | 'ready' | 'paused' | 'partial' | 'failed' | 'cancelled';

export interface ImportItem {
  fileId: string;
  name: string;
  status: ImportItemStatus;
  documentId?: string;
  pagesDone: number;
  pageCount?: number;
  errorCode?: string;
}

/** Narrow view of DocumentProcessor so the controller is testable without native code. */
export interface ImportProcessor {
  process(name: string, source: NativeDocumentSource, resumeId?: string): Promise<LocalDocument>;
  cancel(): void;
}

export interface DocumentImportOptions {
  session: DocumentSession;
  /** Builds a processor whose onProgress reports persisted page checkpoints. */
  createProcessor(onProgress: (document: LocalDocument) => void): ImportProcessor;
  createSource(file: PickedFile): NativeDocumentSource;
  /** Free bytes for the private copy; null (unknown) is treated as not enough. */
  availableStorageBytes(): number | null;
  onChange?(items: ImportItem[]): void;
}

/** Private copy of the largest file plus a reserve, mirroring the native disk guard. */
const DISK_RESERVE_BYTES = 64 * 1024 * 1024;
const STOP_CODES = new Set(['SESSION_CHANGED', 'CANCELLED', 'DEVICE_PAUSED', 'DEVICE_HOT', 'APP_BACKGROUND', 'DISK_FULL', 'OUT_OF_MEMORY']);

/**
 * What the user can usefully do after an import stopped with `code`:
 * - `continue`: resume from the checkpoint now (stopped by the user or by leaving the app);
 * - `cool-down`: resume only after the device is no longer too hot (policy pauses again otherwise);
 * - `choose-again`: the original file must be picked again;
 * - `retry`: a transient failure where trying again can help;
 * - `none`: the file itself cannot be processed (type, size, pages, password…); retrying cannot help.
 */
export type ImportRecovery = 'continue' | 'cool-down' | 'choose-again' | 'retry' | 'none';
const CONTINUE = new Set(['CANCELLED', 'APP_BACKGROUND', 'DEVICE_PAUSED']);
const CHOOSE_AGAIN = new Set(['SOURCE_CHANGED', 'SOURCE_UNAVAILABLE', 'PERMISSION_DENIED', 'SOURCE_UNREADABLE', 'INVALID_URI', 'RESUME_ONE_FILE']);
const PERMANENT = new Set(['UNSUPPORTED_TYPE', 'EMPTY_FILE', 'PDF_INVALID', 'IMAGE_INVALID', 'PDF_LOCKED', 'FILE_TOO_LARGE', 'IMAGE_TOO_LARGE',
  'INVALID_PAGE_COUNT', 'TEXT_TOO_LONG', 'NATIVE_UNAVAILABLE', 'ATTACHMENTS_INVALID', 'DUPLICATE_ATTACHMENT']);
export function importRecovery(code: string | undefined): ImportRecovery {
  if (code === 'DEVICE_HOT') return 'cool-down';
  if (code && CONTINUE.has(code)) return 'continue';
  if (code && CHOOSE_AGAIN.has(code)) return 'choose-again';
  if (code && PERMANENT.has(code)) return 'none';
  return 'retry';
}

/**
 * Imports up to three picked files one after another (AC-25: sequential, no hidden partial
 * batch). Each file becomes a local document with page checkpoints; a device pause, cancel or
 * session change stops the batch and leaves the remaining files waiting for an explicit resume.
 * Nothing here uploads: cloud processing is a separate, consented feature.
 */
export class DocumentImportController {
  private items: ImportItem[] = [];
  private processor: ImportProcessor | null = null;
  private running = false;
  private cancelled = false;

  constructor(private readonly options: DocumentImportOptions) {}

  snapshot(): ImportItem[] {
    return this.items.map((item) => ({ ...item }));
  }

  get busy(): boolean {
    return this.running;
  }

  /** Rejects the whole selection when any file breaks the batch rules; nothing is half-imported. */
  async importAll(files: readonly PickedFile[]): Promise<ImportItem[]> {
    this.check();
    if (this.running) throw new DocumentError('DOCUMENT_BUSY');
    const validation = validateAttachments(files.map((file) => ({ kind: file.kind, sizeBytes: file.sizeBytes, pdfPages: file.kind === 'pdf' ? file.pdfPages ?? null : undefined })));
    // Pickers do not report PDF page counts, and some content providers omit the size. Both are
    // checked by native inspect() before any page is extracted (≤50 pages, ≤25 MB counted from the
    // real bytes). A known value above the limit still fails here.
    const deferred = new Set(['unknown-pages', 'unknown-size']);
    const blocking = validation.batchErrors.length > 0 || validation.files.some((entry) => entry.errors.some((error) => !deferred.has(error)));
    if (blocking) throw new DocumentError('ATTACHMENTS_INVALID');
    if (new Set(files.map((file) => file.id)).size !== files.length) throw new DocumentError('DUPLICATE_ATTACHMENT');
    this.items = files.map((file) => ({ fileId: file.id, name: file.name, status: 'waiting', pagesDone: 0 }));
    this.emit();
    return this.runQueue(files.map((file) => ({ file })));
  }

  /**
   * Continues a paused/partial document from its last checkpoint. The processor refuses when the
   * re-picked file's checksum/page count differ (SOURCE_CHANGED), so a different file never merges.
   */
  async resume(file: PickedFile, documentId: string): Promise<ImportItem[]> {
    this.check();
    if (this.running) throw new DocumentError('DOCUMENT_BUSY');
    const existing = this.items.find((item) => item.documentId === documentId);
    this.items = [existing ? { ...existing, status: 'waiting', errorCode: undefined } : { fileId: file.id, name: file.name, status: 'waiting', pagesDone: 0, documentId }];
    this.emit();
    return this.runQueue([{ file, resumeId: documentId }]);
  }

  cancel(): void {
    this.cancelled = true;
    this.processor?.cancel();
  }

  private async runQueue(queue: { file: PickedFile; resumeId?: string }[]): Promise<ImportItem[]> {
    this.running = true;
    this.cancelled = false;
    try {
      for (let index = 0; index < queue.length; index += 1) {
        const { file, resumeId } = queue[index];
        if (this.cancelled) { this.markRemaining(index, 'cancelled', 'CANCELLED'); break; }
        if (!this.options.session.isCurrent()) break;
        const free = this.options.availableStorageBytes();
        if (free === null || !Number.isFinite(free) || free < (file.sizeBytes ?? 25_000_000) + DISK_RESERVE_BYTES) {
          this.update(index, { status: 'failed', errorCode: 'DISK_FULL' });
          this.markRemaining(index + 1, 'waiting');
          break;
        }
        const code = await this.importOne(index, file, resumeId);
        if (code && STOP_CODES.has(code)) {
          this.markRemaining(index + 1, code === 'CANCELLED' ? 'cancelled' : 'waiting', code === 'CANCELLED' ? 'CANCELLED' : undefined);
          break;
        }
      }
      return this.snapshot();
    } finally {
      this.processor = null;
      this.running = false;
    }
  }

  /** Returns the stop/error code, or undefined when the file finished or failed on its own. */
  private async importOne(index: number, file: PickedFile, resumeId?: string): Promise<string | undefined> {
    this.update(index, { status: 'processing', errorCode: undefined });
    let source: NativeDocumentSource;
    try { source = this.options.createSource(file); }
    catch (error) {
      const code = error instanceof DocumentError ? error.code : 'EXTRACTION_FAILED';
      this.update(index, { status: 'failed', errorCode: code });
      return code;
    }
    this.processor = this.options.createProcessor((document) => {
      if (this.options.session.isCurrent()) {
        this.update(index, { documentId: document.id, pagesDone: document.pages.length, pageCount: document.pageCount });
      }
    });
    try {
      const document = await this.processor.process(file.name, source, resumeId);
      const status: ImportItemStatus = document.status === 'ready' ? 'ready' : document.status === 'paused' ? 'paused' : document.status === 'partial' ? 'partial' : 'failed';
      this.update(index, {
        status, documentId: document.id, pagesDone: document.pages.length, pageCount: document.pageCount,
        ...(document.errorCode ? { errorCode: document.errorCode } : {}),
      });
      return status === 'paused' ? document.errorCode ?? 'DEVICE_PAUSED' : undefined;
    } catch (error) {
      const code = error instanceof DocumentError ? error.code : 'EXTRACTION_FAILED';
      if (this.options.session.isCurrent()) {
        const item = this.items[index];
        // A processor failure after checkpoints keeps the saved pages: partial, not lost.
        this.update(index, { status: code === 'CANCELLED' ? 'cancelled' : item.pagesDone ? 'partial' : 'failed', errorCode: code });
      }
      return code;
    }
  }

  private markRemaining(from: number, status: ImportItemStatus, errorCode?: string): void {
    for (let index = from; index < this.items.length; index += 1) {
      if (this.items[index].status === 'waiting') this.update(index, { status, ...(errorCode ? { errorCode } : {}) });
    }
  }

  private update(index: number, change: Partial<ImportItem>): void {
    if (!this.items[index]) return;
    this.items = this.items.map((item, position) => position === index ? { ...item, ...change } : item);
    this.emit();
  }

  private check(): void {
    requireDocumentSession(this.options.session);
  }

  private emit(): void {
    try { this.options.onChange?.(this.snapshot()); } catch { /* Observer failure cannot change import state. */ }
  }
}
