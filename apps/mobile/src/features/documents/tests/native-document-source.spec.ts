import { selectDevicePolicy, type DeviceState } from '../services/device-policy';
import { createDeviceSampler, createDeviceStatusReader, readAvailableStorage, readNetworkState, toDeviceState } from '../services/device-state-reader';
import { DocumentProcessor } from '../services/document-processor';
import { readCapabilities, type LensDocumentsBinding } from '../services/native-binding';
import { createNativeDocumentSource } from '../services/native-document-source';
import { documentFixture } from './fixtures';

const CHECKSUM = 'a'.repeat(64);
const standard: DeviceState = { totalRamBytes: 12e9, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none', foreground: true };

function fakeBinding(overrides: Partial<LensDocumentsBinding> = {}) {
  const calls: string[] = [];
  const binding: LensDocumentsBinding = {
    getCapabilities: () => ({ sdkInt: 34, pdfRender: true, pdfTextLayer: false, ocr: true, thermalStatus: true }),
    getDeviceState: () => ({ totalRamBytes: 12e9, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none' }),
    getAvailableStorageBytes: () => 5e9,
    inspect: async (uri, taskId) => { calls.push(`inspect:${uri}:${taskId}`); return { kind: 'pdf', sizeBytes: 1200, pageCount: 2, checksum: CHECKSUM }; },
    extractPage: async (taskId, page, edge, pixels) => { calls.push(`extract:${taskId}:${page}:${edge}:${pixels}`); return { page, text: `Trang ${page}`, method: 'ocr', width: 100, height: 100 }; },
    cancel: (taskId) => { calls.push(`cancel:${taskId}`); },
    release: async (taskId) => { calls.push(`release:${taskId}`); },
    ...overrides,
  };
  return { binding, calls };
}

const source = (binding: LensDocumentsBinding | null, uri = 'content://picker/doc.pdf') =>
  createNativeDocumentSource({ binding, uri, createTaskId: () => 'task-00000001' });
const signal = () => new AbortController().signal;

describe('native document source adapter', () => {
  it('inspects then extracts with the policy budget and releases once', async () => {
    const { binding, calls } = fakeBinding();
    const native = source(binding);
    expect(await native.inspect(signal())).toEqual({ kind: 'pdf', sizeBytes: 1200, pageCount: 2, checksum: CHECKSUM });
    const policy = selectDevicePolicy({ ...standard, totalRamBytes: 3e9 });
    expect(await native.extractPage(1, policy, signal())).toEqual({ page: 1, text: 'Trang 1', method: 'ocr' });
    await native.release();
    await native.release();
    expect(calls).toEqual(['inspect:content://picker/doc.pdf:task-00000001', 'extract:task-00000001:1:1600:1300000', 'release:task-00000001']);
    await expect(native.extractPage(2, policy, signal())).rejects.toThrow('SOURCE_RELEASED');
  });

  it('keeps the full pixel budget for photos on a saving device', async () => {
    const { binding, calls } = fakeBinding({ inspect: async () => ({ kind: 'image', sizeBytes: 1200, pageCount: 1, checksum: CHECKSUM }) });
    const native = source(binding); await native.inspect(signal());
    await native.extractPage(1, selectDevicePolicy({ ...standard, totalRamBytes: 3e9 }), signal());
    expect(calls).toEqual(['extract:task-00000001:1:1600:2000000']);
  });

  it('refuses missing native, remote URIs, uninspected and out-of-range pages, and paused policies', async () => {
    expect(() => source(null)).toThrow('NATIVE_UNAVAILABLE');
    const { binding } = fakeBinding();
    expect(() => source(binding, 'https://evil.example/doc.pdf')).toThrow('INVALID_URI');
    expect(() => createNativeDocumentSource({ binding, uri: 'file:///x.pdf', createTaskId: () => 'bad id' })).toThrow('INVALID_TASK');
    const native = source(binding);
    const policy = selectDevicePolicy(standard);
    await expect(native.extractPage(1, policy, signal())).rejects.toThrow('SOURCE_NOT_INSPECTED');
    await native.inspect(signal());
    await expect(native.extractPage(3, policy, signal())).rejects.toThrow('INVALID_PAGE');
    await expect(native.extractPage(1, selectDevicePolicy({ ...standard, thermal: 'severe' }), signal())).rejects.toThrow('DEVICE_PAUSED');
  });

  it('maps native error codes and hides unknown ones', async () => {
    const locked = fakeBinding({ inspect: async () => { throw Object.assign(new Error('x'), { code: 'PDF_LOCKED' }); } });
    await expect(source(locked.binding).inspect(signal())).rejects.toMatchObject({ code: 'PDF_LOCKED' });
    const odd = fakeBinding({ inspect: async () => { throw Object.assign(new Error('/data/user/0/secret'), { code: 'ERR_WEIRD' }); } });
    await expect(source(odd.binding).inspect(signal())).rejects.toMatchObject({ code: 'EXTRACTION_FAILED' });
  });

  it.each([
    ['wrong kind', { kind: 'docx', sizeBytes: 1, pageCount: 1, checksum: CHECKSUM }],
    ['fractional size', { kind: 'pdf', sizeBytes: 1.5, pageCount: 1, checksum: CHECKSUM }],
    ['missing checksum', { kind: 'pdf', sizeBytes: 1, pageCount: 1 }],
    ['not an object', 'pdf'],
  ])('rejects malformed inspect output: %s', async (_name, output) => {
    const { binding } = fakeBinding({ inspect: async () => output });
    await expect(source(binding).inspect(signal())).rejects.toThrow('EXTRACTION_FAILED');
  });

  it('rejects page output for another page, wrong method or oversized text', async () => {
    for (const output of [{ page: 2, text: 'x', method: 'ocr' }, { page: 1, text: 'x', method: 'edited' }, { page: 1, text: 5, method: 'ocr' }]) {
      const { binding } = fakeBinding({ extractPage: async () => output });
      const native = source(binding);
      await native.inspect(signal());
      await expect(native.extractPage(1, selectDevicePolicy(standard), signal())).rejects.toThrow('EXTRACTION_FAILED');
    }
    const { binding } = fakeBinding({ extractPage: async () => ({ page: 1, text: 'x'.repeat(50_001), method: 'ocr' }) });
    const native = source(binding);
    await native.inspect(signal());
    await expect(native.extractPage(1, selectDevicePolicy(standard), signal())).rejects.toThrow('TEXT_TOO_LONG');
  });

  it('preserves original PDF text and OCR methods independently on mixed documents', async () => {
    const original = 'Tiếng Việt — hợp đồng\nDòng thứ hai';
    const { binding } = fakeBinding({ extractPage: async (_task, page) =>
      ({ page, text: page === 1 ? original : 'Scanned page', method: page === 1 ? 'text' : 'ocr' }) });
    const native = source(binding);
    await native.inspect(signal());
    expect(await native.extractPage(1, selectDevicePolicy(standard), signal())).toEqual({ page: 1, text: original, method: 'text' });
    expect(await native.extractPage(2, selectDevicePolicy(standard), signal())).toMatchObject({ page: 2, method: 'ocr' });
    await native.release();
  });

  it('rejects text-layer results for images and reports native text overflow', async () => {
    const { binding } = fakeBinding({
      inspect: async () => ({ kind: 'image', sizeBytes: 100, pageCount: 1, checksum: CHECKSUM }),
      extractPage: async () => ({ page: 1, text: 'x', method: 'text' }),
    });
    const native = source(binding);
    await native.inspect(signal());
    await expect(native.extractPage(1, selectDevicePolicy(standard), signal())).rejects.toThrow('EXTRACTION_FAILED');
    const overflow = source(fakeBinding({ extractPage: async () => { throw { code: 'TEXT_TOO_LONG' }; } }).binding);
    await overflow.inspect(signal());
    await expect(overflow.extractPage(1, selectDevicePolicy(standard), signal())).rejects.toThrow('TEXT_TOO_LONG');
  });

  it('abort rejects promptly and asks native to cancel, even if native never settles', async () => {
    const { binding, calls } = fakeBinding({ inspect: () => new Promise(() => undefined) });
    const controller = new AbortController();
    const pending = source(binding).inspect(controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow('CANCELLED');
    expect(calls).toContain('cancel:task-00000001');
    const already = new AbortController();
    already.abort();
    await expect(source(fakeBinding().binding).inspect(already.signal)).rejects.toThrow('CANCELLED');
  });

  it('release failure is reported as RESOURCE_RELEASE_FAILED', async () => {
    const { binding } = fakeBinding({ release: async () => { throw new Error('io'); } });
    await expect(source(binding).release()).rejects.toThrow('RESOURCE_RELEASE_FAILED');
  });

  it('drives DocumentProcessor end to end with checkpoints and native release', async () => {
    const fixture = documentFixture();
    try {
      const { binding, calls } = fakeBinding();
      const processor = new DocumentProcessor({
        store: fixture.store, session: fixture.identity, createId: () => 'doc-native-1', now: () => 1000,
        sampleDevice: createDeviceSampler({ binding, isForeground: () => true }),
      });
      const document = await processor.process('Bao cao.pdf', source(binding));
      expect(document).toMatchObject({ status: 'ready', pageCount: 2, sourceChecksum: CHECKSUM });
      expect(document.pages.map((page) => page.text)).toEqual(['Trang 1', 'Trang 2']);
      // High-RAM healthy device gets the standard 2400 px OCR budget.
      expect(calls.filter((call) => call.startsWith('extract'))).toEqual(['extract:task-00000001:1:2400:2000000', 'extract:task-00000001:2:2400:2000000']);
      expect(calls.at(-1)).toBe('release:task-00000001');
    } finally { fixture.close(); }
  });
});

describe('device state reader', () => {
  it('validates each reading independently', () => {
    expect(toDeviceState({ totalRamBytes: 6e9, lowMemory: true, batteryPercent: 101, batterySaver: 'yes', thermal: 'hot' }, true)).toEqual({
      totalRamBytes: 6e9, lowMemory: true, batteryPercent: null, batterySaver: null, thermal: null, foreground: true,
    });
    expect(toDeviceState(null, false)).toEqual({ totalRamBytes: null, lowMemory: null, batteryPercent: null, batterySaver: null, thermal: null, foreground: false });
    expect(toDeviceState({ totalRamBytes: -1, batteryPercent: 19.5, thermal: 'moderate' }, true)).toMatchObject({ totalRamBytes: null, batteryPercent: null, thermal: 'moderate' });
  });

  it('a missing or throwing module yields conservative unknown readings', async () => {
    const throwing = fakeBinding({ getDeviceState: () => { throw new Error('binder died'); } }).binding;
    const state = await createDeviceSampler({ binding: throwing, isForeground: () => true })();
    expect(selectDevicePolicy(state)).toMatchObject({ mode: 'conservative', ramTier: 'unknown', reasons: ['unknown-sensor'] });
    expect((await createDeviceSampler({ binding: null, isForeground: () => false })()).foreground).toBe(false);
  });

  it('storage and capabilities fail closed', () => {
    expect(readAvailableStorage(fakeBinding().binding)).toBe(5e9);
    expect(readAvailableStorage(fakeBinding({ getAvailableStorageBytes: () => 0 }).binding)).toBe(0);
    expect(readAvailableStorage(fakeBinding({ getAvailableStorageBytes: () => -1 }).binding)).toBeNull();
    expect(readAvailableStorage(null)).toBeNull();
    expect(readAvailableStorage(fakeBinding({ getAvailableStorageBytes: () => Number.NaN }).binding)).toBeNull();
    expect(readCapabilities(fakeBinding().binding)).toEqual({ sdkInt: 34, pdfRender: true, pdfTextLayer: false, ocr: true, thermalStatus: true });
    expect(readCapabilities(null)).toMatchObject({ pdfRender: false, ocr: false });
    expect(readCapabilities(fakeBinding({ getCapabilities: () => ({ ocr: 'true' }) }).binding).ocr).toBe(false);
  });

  it('reads connectivity class defensively, including builds without the native method', async () => {
    expect(readNetworkState(fakeBinding({ getNetworkState: () => ({ connected: true, transport: 'cellular', metered: true }) }).binding))
      .toEqual({ connected: true, transport: 'cellular', metered: true });
    const unknown = { connected: null, transport: null, metered: null };
    expect(readNetworkState(fakeBinding().binding)).toEqual(unknown);
    expect(readNetworkState(null)).toEqual(unknown);
    expect(readNetworkState(fakeBinding({ getNetworkState: () => { throw new Error('binder died'); } }).binding)).toEqual(unknown);
    expect(readNetworkState(fakeBinding({ getNetworkState: () => ({ connected: 'yes', transport: 'satellite', metered: 1 }) }).binding)).toEqual(unknown);
    const status = await createDeviceStatusReader({ binding: fakeBinding({ getNetworkState: () => ({ connected: false, transport: 'none', metered: null }) }).binding, isForeground: () => true })();
    expect(status).toEqual({ state: { ...standard }, availableStorageBytes: 5e9, network: { connected: false, transport: 'none', metered: null } });
  });
});
