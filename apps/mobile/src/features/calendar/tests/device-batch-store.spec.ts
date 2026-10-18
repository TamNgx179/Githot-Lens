jest.mock('expo-secure-store', () => ({}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn() }));
import { deviceBatchStore } from '../services/device-batch-store';
import { newCreateBatch } from '../model/device-create-batch';
let serial = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`;
const batch = () => newCreateBatch('owner', { title: 'Tiếng Việt 😀'.repeat(8), date: '2026-10-17', start: '09:00', end: '10:00' }, [{ id: '1', identity: 'a'.repeat(64), name: 'Calendar', timezone: 'UTC', localOnly: true, writable: true }], [[]], uuid);
const setup = () => {
  const rows = new Map<string, string>();
  const storage = { getItemAsync: jest.fn(async (key: string) => rows.get(key) ?? null), setItemAsync: jest.fn(async (key: string, value: string) => { rows.set(key, value); }), deleteItemAsync: jest.fn(async (key: string) => { rows.delete(key); }) };
  return { rows, storage, store: deviceBatchStore('owner', storage, uuid) };
};
it('restores encrypted-storage snapshots across store instances with bounded Unicode-safe values', async () => {
  const { rows, storage, store } = setup(), original = batch(); await store.save(original);
  expect(await deviceBatchStore('owner', storage, uuid).load()).toEqual(original);
  expect([...rows.values()].every(value => Buffer.byteLength(value, 'utf8') <= 1400)).toBe(true);
});
it('keeps previous snapshot if a chunk fails before pointer publication', async () => {
  const { storage, store } = setup(), original = batch(); await store.save(original);
  storage.setItemAsync.mockRejectedValueOnce(new Error('full'));
  const changed = structuredClone(original); changed.children[0].state = 'sending';
  await expect(store.save(changed)).rejects.toThrow('full'); expect(await store.load()).toEqual(original);
});
it('keeps previous snapshot if pointer publication fails after complete chunks', async () => {
  const { storage, store } = setup(), original = batch(); await store.save(original);
  const originalSet = storage.setItemAsync.getMockImplementation()!;
  const pointerKey = storage.getItemAsync.mock.calls[0][0];
  storage.setItemAsync.mockImplementation(async (key, value) => { if (key === pointerKey) throw new Error('pointer failed'); await originalSet(key, value); });
  await expect(store.save({ ...original, createdAt: original.createdAt + 1 })).rejects.toThrow('pointer failed');
  expect(await store.load()).toEqual(original);
});
it('isolates owners and explicitly clears only batch progress', async () => {
  const { storage, store } = setup(); await store.save(batch());
  expect(await deviceBatchStore('another-owner', storage, uuid).load()).toBeNull();
  await expect(deviceBatchStore('another-owner', storage, uuid).save(batch())).rejects.toThrow('SOURCE_CHANGED');
  await store.clear(); expect(await store.load()).toBeNull();
});
it('rejects incomplete/corrupt snapshots instead of treating them as no pending batch', async () => {
  const { rows, store } = setup(); await store.save(batch());
  const chunk = [...rows.keys()].find(key => /-0$/.test(key))!; rows.delete(chunk);
  await expect(store.load()).rejects.toThrow('STORAGE_FAILED');
});
