export const ATTACHMENT_LIMITS = Object.freeze({ count: 3, bytesPerFile: 25_000_000, totalBytes: 75_000_000, pdfPages: 50 });

/** Picker metadata is only a precheck; parsers/server must verify real bytes and MIME. */
export interface AttachmentMetadata {
  sizeBytes: number | null;
  kind: 'image' | 'pdf' | 'text';
  pdfPages?: number | null;
}

export type AttachmentError = 'unknown-size' | 'invalid-size' | 'file-too-large' | 'unknown-pages' | 'invalid-pages' | 'too-many-pages';

export interface AttachmentValidation {
  valid: boolean;
  remainingSlots: number;
  canAdd: boolean;
  totalBytes: number | null;
  batchErrors: ('empty-selection' | 'too-many-files' | 'total-too-large')[];
  files: { index: number; errors: AttachmentError[] }[];
}

export function validateAttachments(attachments: readonly AttachmentMetadata[]): AttachmentValidation {
  const batchErrors: AttachmentValidation['batchErrors'] = [];
  if (attachments.length === 0) batchErrors.push('empty-selection');
  if (attachments.length > ATTACHMENT_LIMITS.count) batchErrors.push('too-many-files');
  let total: number | null = 0;
  const files = attachments.map((attachment, index) => {
    const errors: AttachmentError[] = [];
    if (attachment.sizeBytes === null) {
      errors.push('unknown-size');
      total = null;
    } else if (!Number.isSafeInteger(attachment.sizeBytes) || attachment.sizeBytes <= 0) {
      errors.push('invalid-size');
      total = null;
    } else {
      if (attachment.sizeBytes > ATTACHMENT_LIMITS.bytesPerFile) errors.push('file-too-large');
      if (total !== null) {
        total += attachment.sizeBytes;
        if (!Number.isSafeInteger(total)) total = null;
      }
    }
    if (attachment.kind === 'pdf') {
      if (attachment.pdfPages == null) errors.push('unknown-pages');
      else if (!Number.isSafeInteger(attachment.pdfPages) || attachment.pdfPages <= 0) errors.push('invalid-pages');
      else if (attachment.pdfPages > ATTACHMENT_LIMITS.pdfPages) errors.push('too-many-pages');
    }
    return { index, errors };
  });
  if (total !== null && total > ATTACHMENT_LIMITS.totalBytes) batchErrors.push('total-too-large');
  return {
    valid: batchErrors.length === 0 && files.every((file) => file.errors.length === 0),
    remainingSlots: Math.max(0, ATTACHMENT_LIMITS.count - attachments.length),
    canAdd: attachments.length < ATTACHMENT_LIMITS.count,
    totalBytes: total,
    batchErrors,
    files,
  };
}
