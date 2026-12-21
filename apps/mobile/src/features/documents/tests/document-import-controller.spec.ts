import { selectDevicePolicy, type DeviceState } from '../services/device-policy';
import { DocumentImportController, type PickedFile } from '../services/document-import-controller';
import { importRecovery } from '../services/document-import-controller';
import { DocumentProcessor, type NativeDocumentSource } from '../services/document-processor';
import { DocumentError, type DocumentPage } from '../types/document.types';
import { deferred, documentFixture } from './fixtures';

const healthy: DeviceState = { totalRamBytes: 12e9, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none', foreground: true };

function fakeSource(pages: number, options: { failAt?: number; checksum?: string; gate?: Promise<void> } = {}): NativeDocumentSource & { released: boolean } {
  const source = {
    released: false,
    async inspect() { return { kind: 'pdf' as const, sizeBytes: 1000, pageCount: pages, checksum: options.checksum ?? 'b'.repeat(64) }; },
    async extractPage(page: number): Promise<DocumentPage> {
      if (options.gate && page === 1) await options.gate;
      if (page === options.failAt) throw new DocumentError('OCR_FAILED');
      return { page, text: `Trang ${page}`, method: 'ocr' };
    },
    async release() { source.released = true; },
  };
  return source;
}

const file = (id: string, extra: Partial<PickedFile> = {}): PickedFile => ({ id, name: `${id}.pdf`, uri: `content://picker/${id}`, kind: 'pdf', sizeBytes: 1000, pdfPages: 2, ...extra });

describe('document import controller', () => {
  let fixture: ReturnType<typeof documentFixture>;
  afterEach(() => fixture.close());

  function setup(options: {
    sources?: Record<string, NativeDocumentSource>; device?: () => DeviceState; storage?: () => number | null;
  } = {}) {
    fixture = documentFixture();
    let id = 0;
    const changes: number[] = [];
    const controller = new DocumentImportController({
      session: fixture.identity,
      createProcessor: (onProgress) => new DocumentProcessor({
        store: fixture.store, session: fixture.identity, createId: () => `import-doc-${++id}`, now: () => 1000,
        sampleDevice: async () => (options.device ?? (() => healthy))(), onProgress,
      }),
      createSource: (picked) => options.sources?.[picked.id] ?? fakeSource(2),
      availableStorageBytes: options.storage ?? (() => 5e9),
      onChange: (items) => changes.push(items.length),
    });
    return { controller, changes };
  }

  it('imports files sequentially into ready local documents with progress', async () => {
    const { controller, changes } = setup();
    const items = await controller.importAll([file('a'), file('b')]);
    expect(items.map((item) => [item.status, item.pagesDone, item.pageCount])).toEqual([['ready', 2, 2], ['ready', 2, 2]]);
    const documents = await fixture.service.list();
    expect(documents).toHaveLength(2);
    expect(documents.every((document) => document.status === 'ready')).toBe(true);
    expect(changes.length).toBeGreaterThan(4);
    expect(controller.busy).toBe(false);
  });

  it.each([0, Number.NaN, Number.POSITIVE_INFINITY, -1])('blocks invalid or exhausted disk readings (%s) before opening a source', async (bytes) => {
    const source = fakeSource(2);
    const inspect = jest.spyOn(source, 'inspect');
    const { controller } = setup({ storage: () => bytes, sources: { a: source } });
    const items = await controller.importAll([file('a')]);
    expect(items[0].errorCode).toBe('DISK_FULL');
    expect(inspect).not.toHaveBeenCalled();
    expect(await fixture.service.list()).toEqual([]);
  });

  it('rejects the whole selection when any file breaks the batch rules', async () => {
    const { controller } = setup();
    await expect(controller.importAll([file('a'), file('b'), file('c'), file('d')])).rejects.toThrow('ATTACHMENTS_INVALID');
    await expect(controller.importAll([file('a', { sizeBytes: 25_000_001 })])).rejects.toThrow('ATTACHMENTS_INVALID');
    await expect(controller.importAll([file('a', { pdfPages: 51 })])).rejects.toThrow('ATTACHMENTS_INVALID');
    await expect(controller.importAll([file('a', { pdfPages: 0 })])).rejects.toThrow('ATTACHMENTS_INVALID');
    await expect(controller.importAll([file('a'), file('a')])).rejects.toThrow('DUPLICATE_ATTACHMENT');
    await expect(controller.importAll([])).rejects.toThrow('ATTACHMENTS_INVALID');
    expect(await fixture.service.list()).toHaveLength(0);
  });

  it('accepts PDFs whose page count the picker does not know; native inspect enforces the limit', async () => {
    const { controller } = setup({ sources: { big: fakeSource(51) } });
    const [unknown] = await controller.importAll([file('a', { pdfPages: null }), file('noinfo', { pdfPages: undefined })]);
    expect(unknown).toMatchObject({ status: 'ready', pagesDone: 2 });
    const [tooMany] = await controller.importAll([file('big', { pdfPages: null })]);
    expect(tooMany).toMatchObject({ status: 'failed', errorCode: 'INVALID_PAGE_COUNT', pagesDone: 0 });
  });

  it('a failing file keeps its checkpoints as partial and the next file still runs', async () => {
    const { controller } = setup({ sources: { a: fakeSource(3, { failAt: 2 }) } });
    const items = await controller.importAll([file('a', { pdfPages: 3 }), file('b')]);
    expect(items[0]).toMatchObject({ status: 'partial', pagesDone: 1, errorCode: 'OCR_FAILED' });
    expect(items[1]).toMatchObject({ status: 'ready' });
  });

  it('a device pause stops the batch and leaves later files waiting', async () => {
    let state = healthy;
    const gate = deferred<void>();
    const { controller } = setup({ sources: { a: fakeSource(2, { gate: gate.promise }) }, device: () => state });
    const pending = controller.importAll([file('a'), file('b')]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    state = { ...healthy, thermal: 'severe' };
    expect(selectDevicePolicy(state).mode).toBe('paused');
    gate.resolve();
    const items = await pending;
    expect(items[0]).toMatchObject({ status: 'paused', pagesDone: 1, errorCode: 'DEVICE_HOT' });
    expect(items[1]).toMatchObject({ status: 'waiting' });
  });

  it('resume continues from the checkpoint with the same file and refuses a different one', async () => {
    let state: DeviceState = { ...healthy, foreground: false };
    const { controller } = setup({ device: () => state, sources: { other: fakeSource(2, { checksum: 'c'.repeat(64) }) } });
    const [paused] = await controller.importAll([file('a')]);
    expect(paused).toMatchObject({ status: 'paused', pagesDone: 0, errorCode: 'APP_BACKGROUND' });
    state = healthy;
    const [resumed] = await controller.resume(file('a'), paused.documentId!);
    expect(resumed).toMatchObject({ status: 'ready', pagesDone: 2, documentId: paused.documentId });

    state = { ...healthy, foreground: false };
    const [again] = await controller.importAll([file('c')]);
    state = healthy;
    // Re-picking a different file (other checksum) must never merge into the saved checkpoints.
    const [refused] = await controller.resume(file('other'), again.documentId!);
    expect(refused).toMatchObject({ status: 'failed', errorCode: 'SOURCE_CHANGED' });
    expect((await fixture.service.read(again.documentId!)).pages).toHaveLength(0);
  });

  it('cancel stops the current file and marks the rest cancelled', async () => {
    const gate = deferred<void>();
    const { controller } = setup({ sources: { a: fakeSource(2, { gate: gate.promise }) } });
    const pending = controller.importAll([file('a'), file('b')]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(controller.importAll([file('x')])).rejects.toThrow('DOCUMENT_BUSY');
    controller.cancel();
    gate.resolve();
    const items = await pending;
    expect(items.map((item) => item.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('unknown or low storage fails before any native work', async () => {
    const { controller } = setup({ storage: () => null });
    const items = await controller.importAll([file('a'), file('b')]);
    expect(items).toMatchObject([{ status: 'failed', errorCode: 'DISK_FULL' }, { status: 'waiting' }]);
    expect(await fixture.service.list()).toHaveLength(0);
    fixture.close();
    const low = setup({ storage: () => 1000 + 64 * 1024 * 1024 - 1 });
    expect((await low.controller.importAll([file('a')]))[0]).toMatchObject({ status: 'failed', errorCode: 'DISK_FULL' });
  });

  it('missing native support is reported per file', async () => {
    fixture = documentFixture();
    const controller = new DocumentImportController({
      session: fixture.identity,
      createProcessor: () => ({ process: async () => { throw new Error('unreachable'); }, cancel: () => undefined }),
      createSource: () => { throw new DocumentError('NATIVE_UNAVAILABLE'); },
      availableStorageBytes: () => 5e9,
    });
    const items = await controller.importAll([file('a')]);
    expect(items[0]).toMatchObject({ status: 'failed', errorCode: 'NATIVE_UNAVAILABLE' });
  });

  it('session change stops the batch', async () => {
    const gate = deferred<void>();
    const { controller } = setup({ sources: { a: fakeSource(2, { gate: gate.promise }) } });
    const pending = controller.importAll([file('a'), file('b')]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    fixture.identity.invalidate();
    gate.resolve();
    const items = await pending;
    expect(items[1].status).toBe('waiting');
    expect(() => controller.snapshot()).not.toThrow();
    await expect(controller.importAll([file('c')])).rejects.toThrow('SESSION_CHANGED');
  });
});

describe('import recovery by error code', () => {
  it('offers retry only where trying again can help', () => {
    for (const code of ['OCR_TIMEOUT', 'OCR_FAILED', 'EXTRACTION_FAILED', 'DISK_FULL', 'OUT_OF_MEMORY', 'SOME_NEW_CODE', undefined]) expect(importRecovery(code)).toBe('retry');
    for (const code of ['CANCELLED', 'APP_BACKGROUND', 'DEVICE_PAUSED']) expect(importRecovery(code)).toBe('continue');
    expect(importRecovery('DEVICE_HOT')).toBe('cool-down');
    for (const code of ['SOURCE_CHANGED', 'SOURCE_UNAVAILABLE', 'PERMISSION_DENIED', 'SOURCE_UNREADABLE', 'INVALID_URI', 'RESUME_ONE_FILE']) expect(importRecovery(code)).toBe('choose-again');
    for (const code of ['UNSUPPORTED_TYPE', 'EMPTY_FILE', 'PDF_INVALID', 'IMAGE_INVALID', 'PDF_LOCKED', 'FILE_TOO_LARGE', 'IMAGE_TOO_LARGE',
      'INVALID_PAGE_COUNT', 'TEXT_TOO_LONG', 'NATIVE_UNAVAILABLE', 'ATTACHMENTS_INVALID', 'DUPLICATE_ATTACHMENT']) expect(importRecovery(code)).toBe('none');
  });
});
