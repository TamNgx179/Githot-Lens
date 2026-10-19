import { DocumentError, requireDocumentSession, type DocumentSession } from '../types/document.types';
import { validateAttachments, type AttachmentMetadata, type AttachmentValidation } from './attachment-validation';

export interface SelectedAttachment {
  id: string;
  name: string;
  metadata: AttachmentMetadata;
}

export type CloudAvailability =
  | { status: 'unknown' }
  | { status: 'available' }
  | { status: 'blocked'; reason: 'quota' | 'offline' | 'policy'; retryAt?: number };

export interface AttachmentSnapshot {
  revision: number;
  files: SelectedAttachment[];
  validation: AttachmentValidation;
  cloud: CloudAvailability;
  /** Advisory UI affordance only: not authorization, consent or a quota reservation. */
  canRequestCloud: boolean;
}

/** Local picker selection. Metadata inspection results use CAS to avoid updating a replaced file. */
export class AttachmentSelection {
  private revision = 1;
  private files: SelectedAttachment[] = [];
  private cloud: CloudAvailability = { status: 'unknown' };

  constructor(private readonly session: DocumentSession) {}

  snapshot(): AttachmentSnapshot {
    this.check();
    const files = this.files.map((file) => ({ ...file, metadata: { ...file.metadata } }));
    const validation = validateAttachments(files.map((file) => file.metadata));
    return {
      revision: this.revision, files, validation, cloud: { ...this.cloud },
      canRequestCloud: validation.valid && this.cloud.status === 'available',
    };
  }

  add(file: SelectedAttachment): AttachmentSnapshot {
    this.check();
    this.validateIdentity(file);
    if (this.files.length >= 3) throw new DocumentError('ATTACHMENT_SLOTS_FULL');
    if (this.files.some((candidate) => candidate.id === file.id)) throw new DocumentError('DUPLICATE_ATTACHMENT');
    // Invalid/pending metadata stays visible so users can remove or replace it.
    this.files = [...this.files, this.clone(file)];
    this.revision += 1;
    return this.snapshot();
  }

  remove(id: string): AttachmentSnapshot {
    this.check();
    if (!this.files.some((file) => file.id === id)) throw new DocumentError('ATTACHMENT_NOT_FOUND');
    this.files = this.files.filter((file) => file.id !== id);
    this.revision += 1;
    return this.snapshot();
  }

  replace(id: string, file: SelectedAttachment): AttachmentSnapshot {
    this.check();
    this.validateIdentity(file);
    if (!this.files.some((candidate) => candidate.id === id)) throw new DocumentError('ATTACHMENT_NOT_FOUND');
    if (this.files.some((candidate) => candidate.id !== id && candidate.id === file.id)) throw new DocumentError('DUPLICATE_ATTACHMENT');
    this.files = this.files.map((candidate) => candidate.id === id ? this.clone(file) : candidate);
    this.revision += 1;
    return this.snapshot();
  }

  completeInspection(id: string, revision: number, metadata: AttachmentMetadata): AttachmentSnapshot {
    this.check();
    if (revision !== this.revision) throw new DocumentError('ATTACHMENT_CHANGED');
    const file = this.files.find((candidate) => candidate.id === id);
    if (!file) throw new DocumentError('ATTACHMENT_NOT_FOUND');
    return this.replace(id, { ...file, metadata });
  }

  updateCloud(availability: CloudAvailability): AttachmentSnapshot {
    this.check();
    if (availability.status === 'blocked' && availability.retryAt !== undefined && !Number.isFinite(availability.retryAt)) {
      throw new DocumentError('INVALID_RETRY_TIME');
    }
    this.cloud = { ...availability };
    return this.snapshot();
  }

  clear(): AttachmentSnapshot {
    this.check();
    this.files = [];
    this.revision += 1;
    return this.snapshot();
  }

  private check(): void {
    requireDocumentSession(this.session);
  }

  private clone(file: SelectedAttachment): SelectedAttachment {
    return { ...file, metadata: { ...file.metadata } };
  }

  private validateIdentity(file: SelectedAttachment): void {
    if (!file.id || file.id.length > 200 || !file.name.trim() || file.name.length > 200 || /[\u0000-\u001f]/.test(file.id + file.name)) {
      throw new DocumentError('INVALID_ATTACHMENT');
    }
  }
}
