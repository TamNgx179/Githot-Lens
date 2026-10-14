import { deferred, healthyDevice, nativeSource, processorFixture } from './fixtures';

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
    const resumedSource = nativeSource();
    const resumed = await fixture.processor.process('PDF', resumedSource, 'extracted');
    expect(resumed.status).toBe('ready');
    expect(resumed.pages).toHaveLength(3);
    expect(resumedSource.extractPage).toHaveBeenCalledTimes(2);
    expect((resumedSource.extractPage as jest.Mock).mock.calls[0][0]).toBe(2);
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
});
