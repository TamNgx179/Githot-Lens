import { deferred, healthyDevice, nativeSource, processorFixture } from './fixtures';
import { DocumentProcessor } from '../services/document-processor';
import { DocumentError } from '../types/document.types';

describe('foreground document processor', () => {
  let fixture: ReturnType<typeof processorFixture>;
  beforeEach(() => { fixture = processorFixture(); });
  afterEach(() => { fixture.close(); });

  it('extracts in order, checkpoints each page and releases the source', async () => {
    const source = nativeSource();
    const document = await fixture.processor.process('PDF notes', source);
    expect(document.status).toBe('ready');
    expect(document.pages.map((page) => page.page)).toEqual([1, 2, 3]);
    expect(document.nextPage).toBe(4);
    expect(source.extractPage).toHaveBeenCalledTimes(3);
    expect(source.release).toHaveBeenCalledTimes(1);
    expect((await fixture.store.get('owner-a', document.id))?.status).toBe('ready');
  });

  it('pauses before extraction under severe heat and releases native handles', async () => {
    fixture.close();
    fixture = processorFixture(async () => ({ ...healthyDevice, thermal: 'severe' }));
    const source = nativeSource();
    const document = await fixture.processor.process('PDF', source);
    expect(document.status).toBe('paused');
    expect(document.nextPage).toBe(1);
    expect(document.pages).toEqual([]);
    expect(source.extractPage).not.toHaveBeenCalled();
    expect(source.release).toHaveBeenCalledTimes(1);
  });

  it('uses conservative limits on high-RAM devices under memory pressure', async () => {
    fixture.close();
    fixture = processorFixture(async () => ({ ...healthyDevice, lowMemory: true }));
    const source = nativeSource(1);
    await fixture.processor.process('PDF', source);
    expect(source.extractPage).toHaveBeenCalledWith(1, expect.objectContaining({ mode: 'conservative', ocrMaxLongEdge: 1600, pageConcurrency: 1 }), expect.any(AbortSignal));
  });

  it('holds conservative OCR limits until readings remain safe for the recovery interval', async () => {
    let now = 0;
    const states = [{ ...healthyDevice, lowMemory: true }, healthyDevice, healthyDevice];
    const processor = new DocumentProcessor({
      store: fixture.store, session: fixture.identity, createId: () => 'recovery', now: () => now,
      sampleDevice: async () => states.shift()!,
    });
    const source = nativeSource(3);
    source.extractPage = jest.fn(async (page) => {
      now = page === 1 ? 1_000 : 31_000;
      return { page, text: `Page ${page}`, method: 'ocr' as const };
    });
    await processor.process('PDF', source);
    expect(source.extractPage).toHaveBeenNthCalledWith(1, 1, expect.objectContaining({ mode: 'conservative' }), expect.any(AbortSignal));
    expect(source.extractPage).toHaveBeenNthCalledWith(2, 2, expect.objectContaining({ mode: 'conservative' }), expect.any(AbortSignal));
    expect(source.extractPage).toHaveBeenNthCalledWith(3, 3, expect.objectContaining({ mode: 'standard' }), expect.any(AbortSignal));
  });

  it('checkpoints completed pages, releases the source and pauses before the next page when heat rises', async () => {
    const states = [healthyDevice, { ...healthyDevice, thermal: 'severe' as const }];
    fixture.close(); fixture = processorFixture(async () => states.shift() ?? healthyDevice);
    const source = nativeSource(3);
    const paused = await fixture.processor.process('PDF', source);
    expect(paused.status).toBe('paused');
    expect(paused.nextPage).toBe(2);
    expect(paused.pages).toHaveLength(1);
    expect(source.extractPage).toHaveBeenCalledTimes(1);
    expect(source.release).toHaveBeenCalledTimes(1);
    const resumedSource = nativeSource(3);
    const resumed = await fixture.processor.process('PDF', resumedSource, paused.id);
    expect(resumed.status).toBe('ready');
    expect(resumedSource.extractPage).toHaveBeenNthCalledWith(1, 2, expect.objectContaining({ mode: 'conservative' }), expect.any(AbortSignal));
  });

  it('preserves a disk-full checkpoint for explicit resume without re-extracting saved pages', async () => {
    const source = nativeSource(3);
    const original = source.extractPage;
    source.extractPage = jest.fn(async (page, policy, signal) => {
      if (page === 2) {
        throw new DocumentError('DISK_FULL');
      }
      return original(page, policy, signal);
    });
    await expect(fixture.processor.process('PDF', source)).rejects.toThrow('DISK_FULL');
    const partial = await fixture.service.read('extracted');
    expect(partial.status).toBe('partial'); expect(partial.nextPage).toBe(2);
    expect(source.release).toHaveBeenCalledTimes(1);
    const resumedSource = nativeSource(3);
    const resumed = await fixture.processor.process('PDF', resumedSource, partial.id);
    expect(resumed.status).toBe('ready');
    expect(resumedSource.extractPage).toHaveBeenCalledTimes(2);
    expect(resumed.pages[0]).toEqual(partial.pages[0]);
  });

  it('keeps successfully checkpointed pages when a later page fails', async () => {
    const source = nativeSource();
    source.extractPage = jest.fn(async (page) => {
      if (page === 2) throw new Error('native synthetic error');
      return { page, text: 'saved', method: 'ocr' as const };
    });
    await expect(fixture.processor.process('PDF', source)).rejects.toThrow('EXTRACTION_FAILED');
    const document = await fixture.store.get('owner-a', 'extracted');
    expect(document?.status).toBe('partial');
    expect(document?.nextPage).toBe(2);
    expect(document?.pages).toHaveLength(1);
    expect(document?.errorCode).toBe('EXTRACTION_FAILED');
  });

  it('resumes from a checkpoint only for the same source checksum', async () => {
    const source = nativeSource();
    const extract = source.extractPage;
    source.extractPage = jest.fn(async (page, policy, signal) => {
      if (page === 2) throw new Error('interruption');
      return extract(page, policy, signal);
    });
    await expect(fixture.processor.process('PDF', source)).rejects.toThrow();
    const partial = await fixture.service.read('extracted');
    await fixture.service.savePageSelection(partial.id, partial.version, [1], partial.revision);
    const resumedSource = nativeSource();
    const restartedProcessor = new DocumentProcessor({
      store: fixture.store, session: fixture.identity, createId: () => 'unused', now: () => 1000,
      sampleDevice: async () => healthyDevice,
    });
    const resumed = await restartedProcessor.process('PDF', resumedSource, 'extracted');
    expect(resumed.status).toBe('ready');
    expect(resumed.pages).toHaveLength(3);
    expect(resumed.savedPageSelection).toBeUndefined();
    expect(resumedSource.extractPage).toHaveBeenCalledTimes(2);
    expect((resumedSource.extractPage as jest.Mock).mock.calls[0][0]).toBe(2);
    expect((resumedSource.extractPage as jest.Mock).mock.calls[0][1].mode).toBe('conservative');
  });

  it('rejects a changed source without touching the saved checkpoint', async () => {
    fixture.close();
    fixture = processorFixture(async () => ({ ...healthyDevice, foreground: false }));
    await fixture.processor.process('PDF', nativeSource());
    const changed = nativeSource();
    changed.inspect = async () => ({ kind: 'pdf', sizeBytes: 100, pageCount: 3, checksum: 'b'.repeat(64) });
    await expect(fixture.processor.process('PDF', changed, 'extracted')).rejects.toThrow('SOURCE_CHANGED');
    expect((await fixture.store.get('owner-a', 'extracted'))?.sourceChecksum).toBe('a'.repeat(64));
    expect(changed.extractPage).not.toHaveBeenCalled();
  });

  it('cancels during extraction, discards late text and preserves the checkpoint', async () => {
    const pending = deferred<{ page: number; text: string; method: 'ocr' }>();
    const entered = deferred<void>();
    const source = nativeSource(1);
    source.extractPage = async () => { entered.resolve(); return pending.promise; };
    const work = fixture.processor.process('PDF', source);
    await entered.promise;
    fixture.processor.cancel();
    pending.resolve({ page: 1, text: 'late', method: 'ocr' });
    await expect(work).rejects.toThrow('CANCELLED');
    const saved = await fixture.store.get('owner-a', 'extracted');
    expect(saved?.status).toBe('paused');
    expect(saved?.pages).toEqual([]);
    expect(source.release).toHaveBeenCalledTimes(1);
  });

  it('deletion while extracting cannot resurrect the document', async () => {
    const entered = deferred<void>();
    const pending = deferred<{ page: number; text: string; method: 'ocr' }>();
    const source = nativeSource(1);
    source.extractPage = async () => { entered.resolve(); return pending.promise; };
    const work = fixture.processor.process('PDF', source);
    await entered.promise;
    await fixture.service.delete('extracted');
    pending.resolve({ page: 1, text: 'late', method: 'ocr' });
    await expect(work).rejects.toThrow('DOCUMENT_CHANGED');
    expect(await fixture.store.get('owner-a', 'extracted')).toBeNull();
  });

  it('drops late results after logout and relies on cold-start recovery', async () => {
    const entered = deferred<void>();
    const pending = deferred<{ page: number; text: string; method: 'ocr' }>();
    const source = nativeSource(1);
    source.extractPage = async () => { entered.resolve(); return pending.promise; };
    const work = fixture.processor.process('PDF', source);
    await entered.promise;
    fixture.identity.invalidate();
    pending.resolve({ page: 1, text: 'late', method: 'ocr' });
    await expect(work).rejects.toThrow('SESSION_CHANGED');
    expect((await fixture.store.get('owner-a', 'extracted'))?.pages).toEqual([]);
  });

  it('does not checkpoint a wrong page or oversized text', async () => {
    const source = nativeSource(1);
    source.extractPage = async () => ({ page: 2, text: 'wrong', method: 'ocr' });
    await expect(fixture.processor.process('PDF', source)).rejects.toThrow('INVALID_PAGES');
    expect((await fixture.store.get('owner-a', 'extracted'))?.pages).toEqual([]);
  });

  it('rejects invalid actual-file metadata before creating a document', async () => {
    const source = nativeSource();
    source.inspect = async () => ({ kind: 'pdf', sizeBytes: 25_000_001, pageCount: 3, checksum: 'a'.repeat(64) });
    await expect(fixture.processor.process('PDF', source)).rejects.toThrow('INVALID_FILE_SIZE');
    expect(await fixture.service.list()).toEqual([]);
    expect(source.release).toHaveBeenCalledTimes(1);
  });

  it('prevents two simultaneous tasks on the same processor', async () => {
    const entered = deferred<void>();
    const pending = deferred<{ page: number; text: string; method: 'ocr' }>();
    const source = nativeSource(1);
    source.extractPage = async () => { entered.resolve(); return pending.promise; };
    const work = fixture.processor.process('PDF', source);
    await entered.promise;
    await expect(fixture.processor.process('Other', nativeSource())).rejects.toThrow('DOCUMENT_BUSY');
    pending.resolve({ page: 1, text: 'text', method: 'ocr' });
    await work;
  });
  it.each(['OUT_OF_MEMORY', 'SOURCE_UNREADABLE', 'DISK_FULL'])('retains checkpoints and releases resources for injected %s, then resumes from persisted data', async code => {
    const source = nativeSource(3);
    const extract = source.extractPage;
    source.extractPage = jest.fn(async (page, policy, signal) => {
      if (page === 2) throw new DocumentError(code); // Controlled injection, not real resource exhaustion.
      return extract(page, policy, signal);
    });
    await expect(fixture.processor.process('Synthetic failure', source)).rejects.toThrow(code);
    const saved = await fixture.service.read('extracted');
    expect(saved.pages).toHaveLength(1); expect(saved.nextPage).toBe(2);
    expect(saved.errorCode).toBe(code); expect(source.release).toHaveBeenCalledTimes(1);
    const restarted = new DocumentProcessor({ store: fixture.store, session: fixture.identity,
      createId: () => 'unused', now: () => 5000, sampleDevice: async () => healthyDevice });
    const reopened = nativeSource(3);
    const result = await restarted.process('Synthetic failure', reopened, saved.id);
    expect(result.status).toBe('ready'); expect(result.pages[0]).toEqual(saved.pages[0]);
    expect(reopened.extractPage).toHaveBeenNthCalledWith(1, 2, expect.objectContaining({ mode: 'conservative' }), expect.any(AbortSignal));
    expect(reopened.release).toHaveBeenCalledTimes(1);
  });

});

describe('device pauses are named by cause', () => {
  const build = (fixture: ReturnType<typeof processorFixture>, states: Array<typeof healthyDevice>, extra: { foregroundGraceMs?: number } = {}) => {
    const waits: number[] = [];
    const processor = new DocumentProcessor({ store: fixture.store, session: fixture.identity, createId: () => 'cause', now: () => 1000,
      sampleDevice: async () => ({ ...(states.length > 1 ? states.shift()! : states[0]) }), wait: async (ms) => { waits.push(ms); }, ...extra });
    return { processor, waits };
  };

  it('does not fail a file because the app is still returning from the system file picker', async () => {
    const fixture = processorFixture();
    try {
      const { processor, waits } = build(fixture, [{ ...healthyDevice, foreground: false }, { ...healthyDevice, foreground: false }, healthyDevice]);
      const source = nativeSource(2);
      const document = await processor.process('Picked.pdf', source);
      expect(document.status).toBe('ready');
      expect(document.errorCode).toBeUndefined();
      expect(waits.length).toBeGreaterThan(0);
      // Once foreground, work stays within the existing policy; no limit is lifted for the wait.
      expect(source.extractPage).toHaveBeenNthCalledWith(1, 1, expect.objectContaining({ pageConcurrency: 1 }), expect.any(AbortSignal));
    } finally { fixture.close(); }
  });

  it('pauses with APP_BACKGROUND when the app really stays in the background, without extracting', async () => {
    const fixture = processorFixture();
    try {
      const { processor, waits } = build(fixture, [{ ...healthyDevice, foreground: false }]);
      const source = nativeSource(2);
      const document = await processor.process('Picked.pdf', source);
      expect(document).toMatchObject({ status: 'paused', errorCode: 'APP_BACKGROUND', nextPage: 1 });
      expect(source.extractPage).not.toHaveBeenCalled();
      expect(waits.reduce((sum, ms) => sum + ms, 0)).toBeLessThanOrEqual(1500);
    } finally { fixture.close(); }
  });

  it('pauses at once with DEVICE_HOT under severe heat and never waits it out', async () => {
    const fixture = processorFixture();
    try {
      const { processor, waits } = build(fixture, [{ ...healthyDevice, thermal: 'severe' }]);
      const source = nativeSource(2);
      const document = await processor.process('Hot.pdf', source);
      expect(document).toMatchObject({ status: 'paused', errorCode: 'DEVICE_HOT' });
      expect(source.extractPage).not.toHaveBeenCalled();
      expect(waits).toEqual([]);
    } finally { fixture.close(); }
  });

  it('reports heat, not background, when both apply', async () => {
    const fixture = processorFixture();
    try {
      const { processor } = build(fixture, [{ ...healthyDevice, thermal: 'critical', foreground: false }]);
      expect(await processor.process('Hot.pdf', nativeSource(1))).toMatchObject({ status: 'paused', errorCode: 'DEVICE_HOT' });
    } finally { fixture.close(); }
  });
});
