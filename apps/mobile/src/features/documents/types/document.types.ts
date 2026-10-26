export type DocumentKind = 'text' | 'markdown' | 'pdf' | 'image';
export type DocumentStatus = 'ready' | 'processing' | 'paused' | 'partial' | 'failed';

export interface DocumentPage {
  page: number;
  text: string;
  method: 'text' | 'ocr' | 'edited';
}

export interface DocumentEditorDraft {
  page: number;
  baseVersion: number;
  text: string;
  savedAt: number;
}

export interface LocalDocument {
  id: string;
  ownerId: string;
  name: string;
  kind: DocumentKind;
  version: number;
  revision: number;
  status: DocumentStatus;
  pages: DocumentPage[];
  pageCount: number;
  nextPage: number;
  createdAt: number;
  updatedAt: number;
  errorCode?: string;
  sourceChecksum?: string;
  /** Local-only corrections; never included in selected content until explicitly applied. */
  editorDrafts?: DocumentEditorDraft[];
  /** Local reading selection only; never upload/index consent. Cleared when content changes. */
  savedPageSelection?: { version: number; pages: number[] };
}

export interface DocumentStore {
  list(ownerId: string): Promise<LocalDocument[]>;
  get(ownerId: string, id: string): Promise<LocalDocument | null>;
  insert(document: LocalDocument): Promise<void>;
  /** Must atomically check owner/id/revision. Returns false after deletion or stale write. */
  replace(document: LocalDocument, expectedRevision: number): Promise<boolean>;
  delete(ownerId: string, id: string): Promise<void>;
  deleteAll(ownerId: string): Promise<void>;
}

export interface SelectedContent {
  documentId: string;
  version: number;
  pages: DocumentPage[];
  text: string;
}

/** Root supplies session validity; feature never derives identity from input or email. */
export interface DocumentSession {
  ownerId: string;
  isCurrent(): boolean;
}

export class DocumentError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'DocumentError';
  }
}

export function requireDocumentSession(session: DocumentSession): void {
  if (!session.ownerId || !session.isCurrent()) throw new DocumentError('SESSION_CHANGED');
}

export function cloneDocument(document: LocalDocument): LocalDocument {
  return { ...document, pages: document.pages.map((page) => ({ ...page })),
    ...(document.savedPageSelection ? { savedPageSelection: { ...document.savedPageSelection, pages: [...document.savedPageSelection.pages] } } : {}),
    ...(document.editorDrafts ? { editorDrafts: document.editorDrafts.map((draft) => ({ ...draft })) } : {}) };
}
