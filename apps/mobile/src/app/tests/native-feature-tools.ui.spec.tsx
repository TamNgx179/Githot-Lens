import { AppState } from 'react-native';
import { getDocumentAsync } from 'expo-document-picker';
import { nativeFeatureTools } from '../native-feature-tools';
import { documentFixture } from '../../features/documents/tests/fixtures';
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'synthetic-task' }));
jest.mock('../../../modules/documents', () => ({ get LensDocuments() { return mockNative; } }));
jest.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache/' } }, File: class {
  uri: string; exists = true;
  constructor(...parts: any[]) { this.uri = parts.length === 1 ? parts[0] : parts[0].uri + parts[1]; }
  create() {} write(text: string) { mockWritten.set(this.uri, text); } delete() { mockDeleted.push(this.uri); }
} }));
const mockWritten = new Map<string, string>(), mockDeleted: string[] = [];
let mockNative: any, fixture: ReturnType<typeof documentFixture>;
beforeEach(() => { fixture = documentFixture(); AppState.currentState = 'active'; mockNative = null; mockDeleted.length = 0; mockWritten.clear(); });
afterEach(() => { fixture.close(); jest.clearAllMocks(); });
const features = () => ({ ...fixture.identity, epoch: 1, documents: fixture.service, documentStore: fixture.store, chat: {} as any, onStop: () => () => {} });
it('processes a system-picked PDF through the real local import controller, never cloud', async () => {
  mockNative = { getAvailableStorageBytes: () => 1_000_000_000,
    getDeviceState: () => ({ totalRamBytes: 8_000_000_000, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none' }),
    inspect: jest.fn(async () => ({ kind: 'pdf', sizeBytes: 100, pageCount: 1, checksum: 'a'.repeat(64) })),
    extractPage: jest.fn(async () => ({ page: 1, text: 'Synthetic OCR page', method: 'ocr' })), cancel: jest.fn(), release: jest.fn(async () => {}) };
  (getDocumentAsync as jest.Mock).mockResolvedValue({ canceled: false, assets: [{ name: 'Demo.pdf', uri: 'file:///cache/demo.pdf', mimeType: 'application/pdf', size: 100 }] });
  const tools = nativeFeatureTools(features()), changed = jest.fn();
  const files = await tools.importTools.pickFiles();
  const result = await tools.importTools.createController(changed).importAll(files.filter(file => file.kind === 'pdf' || file.kind === 'image').map(file => ({
    ...file, kind: file.kind === 'pdf' ? 'pdf' : 'image',
  })));
  expect(result[0].status).toBe('ready'); expect((await fixture.service.list())[0].pages[0].text).toBe('Synthetic OCR page');
  tools.dispose(); expect(mockDeleted).toEqual(['file:///cache/demo.pdf']);
});
it('never deletes an original content URI, and keeps missing sensor/network fields unknown', async () => {
  (getDocumentAsync as jest.Mock).mockResolvedValue({ canceled: false, assets: [{ name: 'Demo.png', uri: 'content://original/demo', mimeType: 'image/png', size: 100 }] });
  const tools = nativeFeatureTools(features()); await tools.importTools.pickFiles();
  expect((await tools.readDeviceStatus()).network.connected).toBeNull(); expect((await tools.readDeviceStatus()).state.batteryPercent).toBeNull();
  await tools.deleteFile('content://original/demo'); tools.dispose(); expect(mockDeleted).toEqual([]);
});
it('cleans returned picker cache copies after a session change without accepting the result', async () => {
  let current = true;
  (getDocumentAsync as jest.Mock).mockImplementation(async () => { current = false; return { canceled: false, assets: [{ name: 'Demo.png', uri: 'file:///cache/demo.png', mimeType: 'image/png', size: 100 }] }; });
  const tools = nativeFeatureTools({ ...features(), isCurrent: () => current });
  await expect(tools.importTools.pickFiles()).rejects.toThrow('SESSION_CHANGED'); expect(mockDeleted).toEqual(['file:///cache/demo.png']);
});
