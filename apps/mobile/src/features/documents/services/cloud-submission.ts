import type { CloudJobAction, DocumentJobManifest, DocumentJobSnapshot, DocumentPurpose } from '../../document-jobs';
import type { SelectedContent } from '../types/document.types';

/** Server text intake limits (CloudJobsService): 50,000 characters and 2 MiB of UTF-8 per file. */
export const CLOUD_TEXT_LIMITS = Object.freeze({ characters: 50_000, bytes: 2 * 1024 * 1024 });

export class CloudSubmissionError extends Error {
  constructor(readonly code: 'CLOUD_TEXT_EMPTY' | 'CLOUD_TEXT_TOO_LARGE') { super(code); }
}

export interface CloudSubmissionOptions {
  /** Tâm's CloudJobRuntime: persists the request ID before sending and looks it up on retry. */
  runtime: { readonly action: CloudJobAction; create(input: unknown): Promise<DocumentJobSnapshot> };
  /** Writes exact UTF-8 text to an app-private file and returns its file:// URI. */
  writeText(name: string, text: string): Promise<string>;
  deleteFile(uri: string): Promise<void>;
  sha256Hex(text: string): Promise<string>;
  createId(): string;
  now(): number;
  timezone: string;
  /** Disclosure the user accepted in the confirmation step. */
  consentVersion: string;
}

const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/** Same key order as backend `manifestFingerprint`; `fingerprint` itself is excluded. */
function canonicalManifest(manifest: Omit<DocumentJobManifest, 'fingerprint'>): string {
  return JSON.stringify({ version: 1, clientRequestId: manifest.clientRequestId, purpose: manifest.purpose, consentVersion: manifest.consentVersion,
    confirmed: true, referenceTime: manifest.referenceTime, timezone: manifest.timezone,
    files: manifest.files.map((file) => ({ fileId: file.fileId, mediaType: file.mediaType, byteLength: file.byteLength, sha256: file.sha256 })) });
}

/**
 * Sends one confirmed selection as a text/plain cloud job: create (reserves quota) → upload → submit.
 * Called only after explicit consent in the UI. A failed attempt keeps its manifest so retrying the
 * same content reuses the original request ID (lookup), never creating a second job.
 */
export function createCloudSubmitter(options: CloudSubmissionOptions) {
  const pending = new Map<string, DocumentJobManifest>();
  return async (content: SelectedContent, purpose: Exclude<DocumentPurpose, 'calendar-draft'> = 'extract-text'): Promise<DocumentJobSnapshot> => {
    const text = content.text;
    if (!text.trim()) throw new CloudSubmissionError('CLOUD_TEXT_EMPTY');
    const byteLength = utf8Length(text);
    if (text.length > CLOUD_TEXT_LIMITS.characters || byteLength > CLOUD_TEXT_LIMITS.bytes) throw new CloudSubmissionError('CLOUD_TEXT_TOO_LARGE');
    const sha256 = await options.sha256Hex(text);
    const key = `${content.documentId}:${content.version}:${content.pages.map((page) => page.page).join(',')}:${purpose}:${sha256}`;
    let manifest = pending.get(key);
    if (!manifest) {
      const unsigned = { version: 1 as const, clientRequestId: options.createId(), purpose, consentVersion: options.consentVersion, confirmed: true as const,
        referenceTime: new Date(options.now()).toISOString(), timezone: options.timezone,
        files: [{ fileId: options.createId(), mediaType: 'text/plain' as const, byteLength, sha256 }] };
      manifest = { ...unsigned, fingerprint: await options.sha256Hex(canonicalManifest(unsigned)) };
      pending.set(key, manifest);
    }
    let snapshot = await options.runtime.create(manifest);
    if (snapshot.state === 'uploading') {
      const file = manifest.files[0];
      const uri = await options.writeText(`${file.fileId}.txt`, text);
      try {
        snapshot = await options.runtime.action.uploadInput(snapshot.jobId, { fileId: file.fileId, localUri: uri, byteLength, sha256 });
      } finally {
        await options.deleteFile(uri).catch(() => undefined);
      }
      snapshot = await options.runtime.action.submit(snapshot.jobId);
    }
    pending.delete(key);
    return snapshot;
  };
}
