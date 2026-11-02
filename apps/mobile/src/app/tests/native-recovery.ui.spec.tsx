import { nativeFeatureTools } from '../native-feature-tools';
import { AppState } from 'react-native';
import { documentFixture, deferred } from '../../features/documents/tests/fixtures';

jest.mock('../../../modules/documents', () => ({ get LensDocuments() { return mockNative; } }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache/' } }, File: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'synthetic-task-0001' }));
let mockNative: any;

it('cancels resumed native work when the owning runtime is disposed', async () => {
  AppState.currentState = 'active';
  const fixture = documentFixture();
  const entered = [deferred<void>(), deferred<void>()];
  let pageCall = 0;
  mockNative = {
    getDeviceState: () => ({ totalRamBytes: 8e9, lowMemory: false, batteryPercent: 80, batterySaver: false, thermal: 'none' }),
    getAvailableStorageBytes: () => 5e9,
    inspect: async () => ({ kind: 'pdf', sizeBytes: 100, pageCount: 1, checksum: 'a'.repeat(64) }),
    extractPage: async () => { entered[pageCall++].resolve(); return new Promise(() => {}); },
    cancel: jest.fn(), release: jest.fn(async () => {}),
  };
  const tools = nativeFeatureTools({ ...fixture.identity, documentStore: fixture.store });
  const controller = tools.importTools.createController(() => {});
  const file = { id: 'file-1', name: 'test.pdf', uri: 'content://test/pdf', kind: 'pdf' as const, sizeBytes: 100 };
  try {
    const first = controller.importAll([file]);
    await entered[0].promise;
    controller.cancel();
    const result = await first;
    expect(result[0].status).toBe('cancelled');
    const resumed = controller.resume(file, result[0].documentId!);
    await entered[1].promise;
    tools.dispose();
    expect((await resumed)[0].status).toBe('cancelled');
    expect(mockNative.cancel).toHaveBeenCalledTimes(2);
    expect(mockNative.release).toHaveBeenCalledTimes(2);
    expect((await fixture.service.list())[0].pages).toEqual([]);
    await expect(controller.importAll([file])).rejects.toThrow('SESSION_CHANGED');
    await expect(tools.importTools.pickFiles()).rejects.toThrow('SESSION_CHANGED');
  } finally { tools.dispose(); fixture.close(); }
});
