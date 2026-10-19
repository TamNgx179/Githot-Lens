import { validateAttachments, type AttachmentMetadata } from '../services/attachment-validation';

const file: AttachmentMetadata = { sizeBytes: 25_000_000, kind: 'pdf', pdfPages: 50 };

describe('attachment metadata precheck — BR-42/E-66', () => {
  it('accepts exactly 3 files of 25 MB and 50 PDF pages', () => {
    const result = validateAttachments([file, file, file]);
    expect(result.valid).toBe(true);
    expect(result.totalBytes).toBe(75_000_000);
    expect(result.remainingSlots).toBe(0);
    expect(result.canAdd).toBe(false);
  });

  it('rejects a fourth file without accepting a partial selection', () => {
    const result = validateAttachments([file, file, file, file]);
    expect(result.valid).toBe(false);
    expect(result.files).toHaveLength(4);
    expect(result.batchErrors).toEqual(['too-many-files', 'total-too-large']);
  });

  it('rejects a single byte or page above the limit', () => {
    expect(validateAttachments([{ ...file, sizeBytes: 25_000_001 }]).files[0].errors).toEqual(['file-too-large']);
    expect(validateAttachments([{ ...file, pdfPages: 51 }]).files[0].errors).toEqual(['too-many-pages']);
  });

  it('requires measured size and PDF page count before declaring valid', () => {
    const result = validateAttachments([{ ...file, sizeBytes: null, pdfPages: null }]);
    expect(result.valid).toBe(false);
    expect(result.totalBytes).toBeNull();
    expect(result.files[0].errors).toEqual(['unknown-size', 'unknown-pages']);
  });

  it.each([0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects malformed size/page metadata %s', (value) => {
    const result = validateAttachments([{ ...file, sizeBytes: value, pdfPages: value }]);
    expect(result.valid).toBe(false);
    expect(result.files[0].errors).toEqual(['invalid-size', 'invalid-pages']);
  });

  it('keeps total unknown when any file lacks a size', () => {
    expect(validateAttachments([{ ...file, sizeBytes: null }, file]).totalBytes).toBeNull();
    expect(validateAttachments([file, { ...file, sizeBytes: null }]).totalBytes).toBeNull();
  });

  it('allows removal/replacement to restore available slots', () => {
    const original = Object.freeze([Object.freeze({ ...file }), file, file]);
    const result = validateAttachments(original.slice(0, 2));
    expect(result.valid).toBe(true);
    expect(result.canAdd).toBe(true);
    expect(result.remainingSlots).toBe(1);
    expect(original).toHaveLength(3);
  });

  it('does not require PDF pages for images/text or submit an empty batch', () => {
    expect(validateAttachments([{ sizeBytes: 100, kind: 'image' }, { sizeBytes: 100, kind: 'text' }]).valid).toBe(true);
    expect(validateAttachments([]).batchErrors).toEqual(['empty-selection']);
  });
});
