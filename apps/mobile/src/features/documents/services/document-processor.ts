import {
  DocumentError,
  cloneDocument,
  requireDocumentSession,
  type DocumentKind,
  type DocumentPage,
  type DocumentSession,
  type DocumentStore,
  type LocalDocument,
} from '../types/document.types';
import { type DeviceState, type ProcessingPolicy } from './device-policy';
import { DevicePolicyController } from './device-policy-controller';
import { normalizeDocumentText, validatePages } from './text-ingestion';

export interface NativeDocumentSource {
  /** Inspect actual file bytes/signature/pages, not filename or picker metadata. */
  inspect(signal: AbortSignal): Promise<{ kind: 'pdf' | 'image'; sizeBytes: number; pageCount: number; checksum: string }>;
  extractPage(page: number, policy: ProcessingPolicy, signal: AbortSignal): Promise<DocumentPage>;
  /** Release image/page/file handles even when cancelled or extraction fails. */
  release(): Promise<void>;
}

export interface ProcessorOptions {
  store: DocumentStore;
  session: DocumentSession;
  sampleDevice(): Promise<DeviceState>;
  createId(): string;
  now(): number;
  onProgress?(document: LocalDocument): void;
  /**
   * How long a background-only reading may settle before it counts as a pause, e.g. while the app
   * is returning from the system file picker. Heat is never waited out. Default 1500 ms.
   */
  foregroundGraceMs?: number;
  /** Test seam for the grace wait; defaults to a timer. */
  wait?(ms: number): Promise<void>;
}

const GRACE_STEP_MS = 250;
const HOT: ReadonlySet<DeviceState['thermal']> = new Set(['severe', 'critical', 'emergency', 'shutdown']);

/** Pause cause for the user: heat first (it needs cooling), then app leaving the foreground. */
export function devicePauseCode(state: DeviceState): 'DEVICE_HOT' | 'APP_BACKGROUND' | 'DEVICE_PAUSED' {
  if (HOT.has(state.thermal)) return 'DEVICE_HOT';
  if (!state.foreground) return 'APP_BACKGROUND';
  return 'DEVICE_PAUSED';
}

/** One foreground extraction task; source handles never go into an upload queue. */
export class DocumentProcessor {
  private active: AbortController | null = null;
  private readonly policy = new DevicePolicyController();

  constructor(private readonly options: ProcessorOptions) {}

  cancel(): void {
    this.active?.abort();
  }

  /**
   * A reading taken while Android still reports the app as backgrounded (typically right after the
   * system picker closes) is re-sampled for a short, bounded time. Only the background cause is
   * waited for; any heat reading returns immediately so the policy pauses at once.
   */
  private async settleForeground(state: DeviceState, signal: AbortSignal): Promise<DeviceState> {
    const grace = Math.max(0, this.options.foregroundGraceMs ?? 1500);
    const wait = this.options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    for (let waited = 0; !state.foreground && !HOT.has(state.thermal) && waited < grace; waited += GRACE_STEP_MS) {
      await wait(Math.min(GRACE_STEP_MS, grace - waited));
      this.check(signal);
      state = await this.options.sampleDevice();
    }
    return state;
  }

  async process(name: string, source: NativeDocumentSource, resumeId?: string): Promise<LocalDocument> {
    if (this.active) throw new DocumentError('DOCUMENT_BUSY');
    const controller = new AbortController();
    this.active = controller;
    let document: LocalDocument | undefined;
    let failed = false;
    try {
      this.check(controller.signal);
      if (!name.trim() || name.length > 200 || /[\u0000-\u001f]/.test(name)) throw new DocumentError('INVALID_DOCUMENT_NAME');
      const metadata = await source.inspect(controller.signal);
      this.check(controller.signal);
      this.validateSource(metadata);
      if (resumeId) {
        const saved = await this.options.store.get(this.options.session.ownerId, resumeId);
        this.check(controller.signal);
        if (!saved || saved.ownerId !== this.options.session.ownerId) throw new DocumentError('DOCUMENT_NOT_FOUND');
        if (saved.status === 'ready' || saved.status === 'processing') throw new DocumentError('DOCUMENT_BUSY');
        if (saved.sourceChecksum !== metadata.checksum || saved.pageCount !== metadata.pageCount || saved.kind !== metadata.kind) {
          throw new DocumentError('SOURCE_CHANGED');
        }
        // The next page already pushed the saved text past the total limit; re-rendering and
        // re-OCRing it would fail at the same check on every resume. An edit clears this code.
        if (saved.errorCode === 'TEXT_LIMIT_EXCEEDED') throw new DocumentError('TEXT_LIMIT_EXCEEDED');
        document = cloneDocument(saved);
        this.policy.requireRecovery();
      } else {
        const now = this.options.now();
        document = {
          id: this.options.createId(), ownerId: this.options.session.ownerId, name: name.trim(),
          kind: metadata.kind, version: 1, revision: 1, status: 'paused',
          pages: [], pageCount: metadata.pageCount, nextPage: 1,
          sourceChecksum: metadata.checksum, createdAt: now, updatedAt: now,
        };
        if (!document.id) throw new DocumentError('INVALID_DOCUMENT_ID');
        await this.options.store.insert(document);
        this.check(controller.signal);
      }
      document = await this.commit(document, { status: 'processing', errorCode: undefined });
      // Publish the durable document ID before OCR starts, so cancel/failure on the first
      // page can resume this record instead of inserting a second document.
      this.options.onProgress?.(cloneDocument(document));
      for (let page = document.nextPage; page <= document.pageCount; page += 1) {
        this.check(controller.signal);
        const state = await this.settleForeground(await this.options.sampleDevice(), controller.signal);
        this.check(controller.signal);
        const policy = this.policy.evaluate(state, this.options.now());
        if (policy.mode === 'paused') {
          document = await this.commit(document, { status: 'paused', errorCode: devicePauseCode(state) });
          return cloneDocument(document);
        }
        const extracted = await source.extractPage(page, policy, controller.signal);
        this.check(controller.signal);
        if (extracted.page !== page) throw new DocumentError('INVALID_PAGES');
        const nextPage = { ...extracted, text: normalizeDocumentText(extracted.text) };
        const pages = [...document.pages, nextPage];
        validatePages(pages);
        document = await this.commit(document, { pages, nextPage: page + 1, version: document.version + 1, savedPageSelection: undefined });
        this.check(controller.signal);
        // A page is announced only after the checkpoint has been persisted.
        this.options.onProgress?.(cloneDocument(document));
      }
      document = await this.commit(document, { status: 'ready', errorCode: undefined });
      return cloneDocument(document);
    } catch (error) {
      failed = true;
      // Preserve checkpoints; stale owner/deleted/version-conflict writes cannot resurrect data.
      if (document && this.options.session.isCurrent() && !(error instanceof DocumentError && error.code === 'DOCUMENT_CHANGED')) {
        const cancelled = controller.signal.aborted;
        const code = cancelled ? 'CANCELLED' : error instanceof DocumentError ? error.code : 'EXTRACTION_FAILED';
        try {
          await this.commit(document, {
            status: cancelled ? 'paused' : document.pages.length ? 'partial' : 'failed', errorCode: code,
          });
        } catch { /* A deleted/stale document must remain deleted/stale. */ }
      }
      throw error instanceof DocumentError ? error : new DocumentError('EXTRACTION_FAILED');
    } finally {
      try { await source.release(); }
      catch {
        if (!failed) throw new DocumentError('RESOURCE_RELEASE_FAILED');
      }
      finally { this.active = null; }
    }
  }

  private check(signal: AbortSignal): void {
    requireDocumentSession(this.options.session);
    if (signal.aborted) throw new DocumentError('CANCELLED');
  }

  private async commit(document: LocalDocument, change: Partial<LocalDocument>): Promise<LocalDocument> {
    requireDocumentSession(this.options.session);
    const next = { ...document, ...change, revision: document.revision + 1, updatedAt: this.options.now() };
    if (!await this.options.store.replace(next, document.revision)) throw new DocumentError('DOCUMENT_CHANGED');
    requireDocumentSession(this.options.session);
    return next;
  }

  private validateSource(metadata: { kind: DocumentKind; sizeBytes: number; pageCount: number; checksum: string }): void {
    if (metadata.kind !== 'pdf' && metadata.kind !== 'image') throw new DocumentError('UNSUPPORTED_TYPE');
    if (!Number.isSafeInteger(metadata.sizeBytes) || metadata.sizeBytes <= 0 || metadata.sizeBytes > 25_000_000) {
      throw new DocumentError('INVALID_FILE_SIZE');
    }
    if (!Number.isInteger(metadata.pageCount) || metadata.pageCount < 1 || metadata.pageCount > 50 ||
      (metadata.kind === 'image' && metadata.pageCount !== 1)) throw new DocumentError('INVALID_PAGE_COUNT');
    if (!/^[a-f0-9]{64}$/.test(metadata.checksum)) throw new DocumentError('INVALID_CHECKSUM');
  }
}
