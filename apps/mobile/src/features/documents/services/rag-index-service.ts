import type { RagChunkBatch } from '../../../../../backend/src/features/rag/rag.types';
import { DocumentError, requireDocumentSession, type DocumentSession } from '../types/document.types';
import type { DocumentService } from './document-service';
import { createRagChunks } from './rag-chunking';

/** Consent for sending exactly these pages of exactly this document version for indexing. */
export interface RagIndexConsent {
  id: string;
  ownerId: string;
  documentId: string;
  version: number;
  pages: readonly number[];
  expiresAt: number;
}

export type RemoteIndexStatus = 'indexing' | 'ready';

/**
 * Port to the index API (Phát owns indexing; Tâm owns the job runtime). The client sends one
 * RagChunks v1 batch and reports the server state for that owner/document/version only.
 */
export interface RagIndexClient {
  submit(batch: RagChunkBatch, signal: AbortSignal): Promise<{ status: RemoteIndexStatus; expiresAt?: number }>;
  status(ref: { documentId: string; version: number }, signal: AbortSignal): Promise<{ status: RemoteIndexStatus | 'missing' | 'failed'; expiresAt?: number; errorCode?: string }>;
  /** Acknowledged remote deletion; failures are surfaced so the UI can show "pending cleanup". */
  remove(ref: { documentId: string }, signal: AbortSignal): Promise<void>;
}

export type RagIndexPhase = 'not_indexed' | 'preparing' | 'indexing' | 'ready' | 'failed' | 'stale' | 'cleanup_pending';

export interface RagIndexState {
  documentId: string;
  version: number;
  phase: RagIndexPhase;
  chunkCount?: number;
  expiresAt?: number;
  errorCode?: string;
}

export interface RagIndexServiceOptions {
  documents: DocumentService;
  session: DocumentSession;
  client: RagIndexClient;
  /** Hex SHA-256 of exact UTF-8 text, e.g. expo-crypto digestStringAsync. */
  sha256(text: string): Promise<string>;
  now(): number;
}

/**
 * Mobile side of RAG ingestion (Thanh): selected pages → RagChunks v1 → index client, with state
 * tracked per document version. A version change, deletion, expiry or session change makes a
 * previous index unusable for questions (E-33/E-35); nothing is uploaded without consent.
 */
export class RagIndexService {
  private readonly states = new Map<string, RagIndexState>();
  private readonly active = new Map<string, AbortController>();
  private readonly listeners = new Set<() => void>();

  constructor(private readonly options: RagIndexServiceOptions) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Current state for the document's latest version; an older indexed version reports `stale`. */
  async state(documentId: string): Promise<RagIndexState> {
    this.check();
    const document = await this.options.documents.read(documentId);
    const saved = this.states.get(documentId);
    if (!saved) return { documentId, version: document.version, phase: 'not_indexed' };
    if (saved.version !== document.version) return { ...saved, version: document.version, phase: 'stale' };
    if (saved.phase === 'ready' && saved.expiresAt !== undefined && saved.expiresAt <= this.options.now()) {
      return { ...saved, phase: 'stale', errorCode: 'INDEX_EXPIRED' };
    }
    return { ...saved };
  }

  /** True only when a question may be asked against this exact version right now. */
  async canAsk(documentId: string, version: number): Promise<boolean> {
    const state = await this.state(documentId);
    return state.phase === 'ready' && state.version === version;
  }

  async index(consent: RagIndexConsent): Promise<RagIndexState> {
    this.check();
    const { documentId, version } = consent;
    if (this.active.has(documentId)) throw new DocumentError('INDEX_BUSY');
    this.validateConsent(consent);
    const controller = new AbortController();
    this.active.set(documentId, controller);
    this.set({ documentId, version, phase: 'preparing' });
    try {
      const content = await this.options.documents.select(documentId, version, consent.pages);
      this.ensureCurrent(controller.signal, consent);
      const batch = await createRagChunks(content, {
        ownerId: this.options.session.ownerId, consentId: consent.id, sha256: this.options.sha256, signal: controller.signal,
      });
      this.ensureCurrent(controller.signal, consent);
      this.set({ documentId, version, phase: 'indexing', chunkCount: batch.chunks.length });
      const result = await this.options.client.submit(batch, controller.signal);
      this.ensureCurrent(controller.signal, consent);
      await this.ensureLatestVersion(documentId, version);
      return this.set({
        documentId, version, chunkCount: batch.chunks.length,
        phase: result.status === 'ready' ? 'ready' : 'indexing',
        ...(result.expiresAt !== undefined ? { expiresAt: result.expiresAt } : {}),
      });
    } catch (error) {
      const code = controller.signal.aborted ? 'CANCELLED' : error instanceof DocumentError ? error.code : 'INDEX_FAILED';
      if (this.options.session.isCurrent()) {
        this.set({ documentId, version, phase: code === 'DOCUMENT_CHANGED' ? 'stale' : 'failed', errorCode: code });
      }
      throw new DocumentError(code);
    } finally {
      this.active.delete(documentId);
    }
  }

  /** Polls the server once (foreground); never re-submits on its own. */
  async refresh(documentId: string): Promise<RagIndexState> {
    this.check();
    const saved = this.states.get(documentId);
    if (!saved || (saved.phase !== 'indexing' && saved.phase !== 'ready')) return this.state(documentId);
    const current = await this.state(documentId);
    if (current.phase === 'stale') return current;
    const controller = new AbortController();
    const remote = await this.options.client.status({ documentId, version: saved.version }, controller.signal);
    this.check();
    if (remote.status === 'missing') return this.set({ ...saved, phase: 'not_indexed', errorCode: 'INDEX_MISSING' });
    if (remote.status === 'failed') return this.set({ ...saved, phase: 'failed', errorCode: remote.errorCode ?? 'INDEX_FAILED' });
    return this.set({ ...saved, phase: remote.status, ...(remote.expiresAt !== undefined ? { expiresAt: remote.expiresAt } : {}) });
  }

  cancel(documentId: string): void {
    this.active.get(documentId)?.abort();
  }

  /**
   * Call after a document is edited or deleted locally. Local state is dropped first so no new
   * question can use the old index; remote removal is acknowledged separately.
   */
  async forget(documentId: string): Promise<'removed' | 'cleanup_pending' | 'nothing_to_remove'> {
    this.cancel(documentId);
    const saved = this.states.get(documentId);
    this.states.delete(documentId);
    this.emit();
    if (!saved || saved.phase === 'not_indexed' || saved.phase === 'preparing') return 'nothing_to_remove';
    try {
      await this.options.client.remove({ documentId }, new AbortController().signal);
      return 'removed';
    } catch {
      if (this.options.session.isCurrent()) this.set({ ...saved, phase: 'cleanup_pending', errorCode: 'REMOTE_DELETE_PENDING' });
      return 'cleanup_pending';
    }
  }

  /** Logout/owner switch: cancel everything and forget all local index state. */
  reset(): void {
    for (const controller of this.active.values()) controller.abort();
    this.active.clear();
    this.states.clear();
    this.emit();
  }

  private validateConsent(consent: RagIndexConsent): void {
    if (!consent.id || consent.ownerId !== this.options.session.ownerId || !consent.documentId ||
      !Number.isSafeInteger(consent.version) || consent.version < 1 || !consent.pages.length ||
      !Number.isFinite(consent.expiresAt) || consent.expiresAt <= this.options.now()) {
      throw new DocumentError('CONSENT_REQUIRED');
    }
  }

  private ensureCurrent(signal: AbortSignal, consent: RagIndexConsent): void {
    this.check();
    if (signal.aborted) throw new DocumentError('CANCELLED');
    // Consent can expire while chunks are being prepared or uploaded.
    if (consent.expiresAt <= this.options.now()) throw new DocumentError('CONSENT_REQUIRED');
  }

  private async ensureLatestVersion(documentId: string, version: number): Promise<void> {
    const document = await this.options.documents.read(documentId);
    this.check();
    if (document.version !== version) throw new DocumentError('DOCUMENT_CHANGED');
  }

  private check(): void {
    requireDocumentSession(this.options.session);
  }

  private set(state: RagIndexState): RagIndexState {
    this.states.set(state.documentId, { ...state });
    this.emit();
    return { ...state };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try { listener(); } catch { /* Observer failure cannot change index state. */ }
    }
  }
}
