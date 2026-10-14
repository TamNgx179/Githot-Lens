import { AttachmentSelection } from '../services/attachment-selection';
import { session } from './fixtures';

const file = { id: 'one', name: 'Synthetic.pdf', metadata: { sizeBytes: 100, kind: 'pdf' as const, pdfPages: 1 } };

describe('local attachment selection and UI admission state', () => {
  it('locks adding at three slots while still allowing removal and replacement', () => {
    const selection = new AttachmentSelection(session());
    selection.add(file);
    selection.add({ ...file, id: 'two' });
    const full = selection.add({ ...file, id: 'three' });
    expect(full.validation.remainingSlots).toBe(0);
    expect(full.validation.canAdd).toBe(false);
    expect(() => selection.add({ ...file, id: 'four' })).toThrow('ATTACHMENT_SLOTS_FULL');
    expect(selection.replace('two', { ...file, id: 'replacement' }).files).toHaveLength(3);
    expect(selection.remove('one').validation.remainingSlots).toBe(1);
  });

  it('retains invalid file errors so the user can replace a bad file', () => {
    const selection = new AttachmentSelection(session());
    const invalid = selection.add({ ...file, metadata: { ...file.metadata, sizeBytes: 25_000_001 } });
    expect(invalid.validation.valid).toBe(false);
    expect(invalid.validation.files[0].errors).toEqual(['file-too-large']);
    expect(selection.replace('one', file).validation.valid).toBe(true);
  });

  it('keeps uninspected metadata pending until inspection completes', () => {
    const selection = new AttachmentSelection(session());
    const pending = selection.add({ ...file, metadata: { kind: 'pdf', sizeBytes: null, pdfPages: null } });
    expect(pending.validation.valid).toBe(false);
    const inspected = selection.completeInspection('one', pending.revision, file.metadata);
    expect(inspected.validation.valid).toBe(true);
  });

  it('rejects inspection results after replacement or removal', () => {
    const selection = new AttachmentSelection(session());
    const snapshot = selection.add(file);
    selection.replace('one', { ...file, id: 'replacement' });
    expect(() => selection.completeInspection('one', snapshot.revision, file.metadata)).toThrow('ATTACHMENT_CHANGED');
    const replaced = selection.snapshot();
    selection.remove('replacement');
    expect(() => selection.completeInspection('replacement', replaced.revision, file.metadata)).toThrow('ATTACHMENT_CHANGED');
  });

  it('disables cloud under quota, offline or policy blocks without disabling local validation', () => {
    const selection = new AttachmentSelection(session());
    selection.add(file);
    for (const reason of ['quota', 'offline', 'policy'] as const) {
      const result = selection.updateCloud({ status: 'blocked', reason });
      expect(result.canRequestCloud).toBe(false);
      expect(result.validation.valid).toBe(true);
      expect(result.validation.canAdd).toBe(true);
    }
    expect(selection.updateCloud({ status: 'available' }).canRequestCloud).toBe(true);
  });

  it('requires valid file metadata even when cloud quota is available', () => {
    const selection = new AttachmentSelection(session());
    selection.updateCloud({ status: 'available' });
    expect(selection.snapshot().canRequestCloud).toBe(false);
    selection.add({ ...file, metadata: { ...file.metadata, sizeBytes: null } });
    expect(selection.snapshot().canRequestCloud).toBe(false);
  });

  it('returns detached snapshots and protects picker metadata from mutation', () => {
    const selection = new AttachmentSelection(session());
    const mutable = { ...file, metadata: { ...file.metadata } };
    const result = selection.add(mutable);
    mutable.metadata.sizeBytes = 25_000_001;
    result.files[0].metadata.sizeBytes = 25_000_001;
    expect(selection.snapshot().files[0].metadata.sizeBytes).toBe(100);
  });

  it('blocks stale owner/session access', () => {
    const identity = session();
    const selection = new AttachmentSelection(identity);
    selection.add(file);
    identity.invalidate();
    expect(() => selection.snapshot()).toThrow('SESSION_CHANGED');
    expect(() => selection.remove(file.id)).toThrow('SESSION_CHANGED');
  });

  it('rejects duplicate IDs and unknown remove/replace targets', () => {
    const selection = new AttachmentSelection(session());
    selection.add(file);
    expect(() => selection.add(file)).toThrow('DUPLICATE_ATTACHMENT');
    selection.add({ ...file, id: 'two' });
    expect(() => selection.replace('two', file)).toThrow('DUPLICATE_ATTACHMENT');
    expect(() => selection.remove('missing')).toThrow('ATTACHMENT_NOT_FOUND');
    expect(() => selection.replace('missing', file)).toThrow('ATTACHMENT_NOT_FOUND');
  });

  it('clears selection without silently resetting cloud policy and validates retry time', () => {
    const selection = new AttachmentSelection(session());
    selection.add(file);
    selection.updateCloud({ status: 'blocked', reason: 'quota', retryAt: 1000 });
    expect(selection.clear()).toMatchObject({ files: [], canRequestCloud: false, cloud: { status: 'blocked', reason: 'quota', retryAt: 1000 } });
    expect(() => selection.updateCloud({ status: 'blocked', reason: 'quota', retryAt: NaN })).toThrow('INVALID_RETRY_TIME');
  });
});
