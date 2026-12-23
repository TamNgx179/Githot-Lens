jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => mockRows.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockRows.set(key, value); }),
  deleteItemAsync: jest.fn(async (key: string) => { mockRows.delete(key); }),
}));
import * as SecureStore from 'expo-secure-store';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { cleanupCalendarOwner } from '../services/calendar-owner-cleanup';
import { calendarOwnerStorage } from '../services/calendar-owner-storage';
import { deviceBatchStore } from '../services/device-batch-store';
import { batchStorageKey, eraseStoredBatch } from '../services/batch-storage-cleanup';
import { newCreateBatch } from '../model/device-create-batch';

const mockRows = new Map<string, string>();
let serial = 0;
const uuid = () => '00000000-0000-4000-8000-' + String(++serial).padStart(12, '0');
const owner = () => 'cleanup-owner-' + (++serial);
const batch = (id: string) => newCreateBatch(id, { title: 'Họp tiếng Việt', date: '2026-11-20', start: '09:00', end: '10:00' },
  [{ id: '1', identity: 'a'.repeat(64), name: 'Calendar', timezone: 'UTC', localOnly: true, writable: true }], [[]], uuid);
const clearNative = jest.fn(async () => ({ cleared: true }));
beforeEach(() => {
  mockRows.clear(); jest.clearAllMocks(); clearNative.mockResolvedValue({ cleared: true });
  (requireOptionalNativeModule as jest.Mock).mockReturnValue({ clearCalendarOwner: clearNative });
});
it('erases only the confirmed owner calendar selections, operations, chunks and native journal references', async () => {
  const a = owner(), b = owner(), original = batch(a);
  await deviceBatchStore(a, SecureStore, uuid).save(original);
  await deviceBatchStore(b, SecureStore, uuid).save(batch(b));
  for (const prefix of ['lens-calendar-operation-', 'lens-calendar-source-', 'lens-device-calendar-', 'lens-calendar-links-']) {
    mockRows.set(prefix + a + (prefix.includes('links') ? '-0' : ''), 'private a'); mockRows.set(prefix + b, 'private b');
  }
  await cleanupCalendarOwner(a);
  expect(clearNative).toHaveBeenCalledWith(a, original.children.map(item => item.input.clientRequestId));
  expect([...mockRows.keys()].some(key => key.startsWith(batchStorageKey(a)))).toBe(false);
  expect(mockRows.get('lens-calendar-operation-' + a)).toBeUndefined();
  expect(mockRows.has('lens-calendar-links-' + a + '-0')).toBe(false);
  expect(mockRows.get('lens-calendar-operation-' + b)).toBe('private b');
  expect(await deviceBatchStore(b, SecureStore, uuid).load()).toEqual(expect.objectContaining({ owner: b }));
});
it('fences a delayed storage write and later writes instead of resurrecting erased owner data', async () => {
  const a = owner(), storage = calendarOwnerStorage(a), key = 'lens-calendar-operation-' + a;
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; }), waiting = new Promise<void>(resolve => { release = resolve; });
  (SecureStore.setItemAsync as jest.Mock).mockImplementationOnce(async (name: string, value: string) => { entered(); await waiting; mockRows.set(name, value); });
  const writing = storage.setItemAsync(key, 'late operation'); await started;
  const erasing = cleanupCalendarOwner(a); release(); await writing; await erasing;
  expect(mockRows.has(key)).toBe(false);
  await expect(storage.setItemAsync(key, 'resurrect')).rejects.toThrow('CALENDAR_OWNER_DELETED');
  expect(await storage.getItemAsync(key)).toBeNull();
});
it('keeps erasure retryable after a native failure and preserves other owner storage access', async () => {
  const a = owner(), b = owner(), key = 'lens-calendar-source-' + a;
  mockRows.set(key, 'device'); clearNative.mockRejectedValueOnce(new Error('native disk unavailable'));
  await expect(cleanupCalendarOwner(a)).rejects.toThrow('native disk unavailable'); expect(mockRows.has(key)).toBe(true);
  const other = calendarOwnerStorage(b); await other.setItemAsync('lens-calendar-source-' + b, 'google');
  expect(await other.getItemAsync('lens-calendar-source-' + b)).toBe('google');
  await cleanupCalendarOwner(a); expect(mockRows.has(key)).toBe(false);
});
it('does not claim native metadata is erased on an older APK missing the cleanup function', async () => {
  const a = owner(); mockRows.set('lens-calendar-operation-' + a, 'private');
  (requireOptionalNativeModule as jest.Mock).mockReturnValue(null);
  await expect(cleanupCalendarOwner(a)).rejects.toThrow('REBUILD_REQUIRED');
  expect(mockRows.has('lens-calendar-operation-' + a)).toBe(true);
});
it('erases tracked chunks from an interrupted snapshot that never published its pointer', async () => {
  const a = owner(), store = deviceBatchStore(a, SecureStore, uuid), original = batch(a);
  await store.save(original);
  const key = batchStorageKey(a);
  const originalSet = (SecureStore.setItemAsync as jest.Mock).getMockImplementation()!;
  (SecureStore.setItemAsync as jest.Mock).mockImplementationOnce(originalSet); // inventory
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (name: string, value: string) => {
    if (name === key) throw new Error('pointer interrupted'); mockRows.set(name, value);
  });
  await expect(store.save({ ...original, createdAt: original.createdAt + 1 })).rejects.toThrow('pointer interrupted');
  expect(await deviceBatchStore(a, SecureStore, uuid).load()).toEqual(original);
  // Erasure does not write a snapshot pointer; restoring set affects only the persisted deletion fence.
  (SecureStore.setItemAsync as jest.Mock).mockImplementation(async (name: string, value: string) => { mockRows.set(name, value); });
  await cleanupCalendarOwner(a);
  expect([...mockRows.keys()].some(name => name.startsWith(key))).toBe(false);
});
it('serializes concurrent multi-chunk snapshots so their inventory remains erasable', async () => {
  const a = owner(), original = batch(a), first = deviceBatchStore(a, undefined, uuid), second = deviceBatchStore(a, undefined, uuid);
  await Promise.all([first.save(original), second.save({ ...original, createdAt: original.createdAt + 1 })]);
  expect(await first.load()).toEqual(expect.objectContaining({ createdAt: original.createdAt + 1 }));
  await cleanupCalendarOwner(a);
  expect([...mockRows.keys()].some(key => key.startsWith(batchStorageKey(a)))).toBe(false);
});
it('preserves the revision inventory after a chunk erasure fails and completes on retry', async () => {
  const a = owner(), key = batchStorageKey(a); await deviceBatchStore(a, SecureStore, uuid).save(batch(a));
  const remove = (SecureStore.deleteItemAsync as jest.Mock).getMockImplementation()!;
  let fail = true;
  (SecureStore.deleteItemAsync as jest.Mock).mockImplementation(async (name: string) => {
    if (fail && name.startsWith(key) && name.endsWith('-0')) { fail = false; throw new Error('storage busy'); }
    await remove(name);
  });
  await expect(eraseStoredBatch(a, SecureStore)).rejects.toThrow('storage busy'); expect(mockRows.has(key)).toBe(true);
  await eraseStoredBatch(a, SecureStore); expect([...mockRows.keys()].some(name => name.startsWith(key))).toBe(false);
});
