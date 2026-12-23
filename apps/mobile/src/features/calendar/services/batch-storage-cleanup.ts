export type BatchStorage = { getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void>; deleteItemAsync(key: string): Promise<void> };
export type BatchRevision = { revision: string; count: number };
export const batchStorageKey = (owner: string) => 'lens-create-batch-' + Array.from(owner).map(char => char.codePointAt(0)!.toString(16)).join('-');
export const editStorageKey = (owner: string) => batchStorageKey(owner).replace('lens-create-', 'lens-edit-');
export function parseBatchRevision(raw: string | null): BatchRevision | null {
  if (!raw) return null;
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' || !/^[a-f0-9-]{36}$/i.test(value.revision) || !Number.isInteger(value.count) || value.count < 1 || value.count > 2000) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
  return { revision: value.revision, count: value.count };
}
export async function batchRevisions(key: string, storage: BatchStorage): Promise<BatchRevision[]> {
  const raw = await storage.getItemAsync(key + '-revisions');
  const revisions: unknown = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(revisions) || revisions.length > 12) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
  return revisions.map(value => parseBatchRevision(JSON.stringify(value))!);
}
/** Keep the pointer/index until all chunks are erased; every partial erasure is safely retryable. */
export async function eraseStoredBatch(owner: string, storage: BatchStorage, key = batchStorageKey(owner)) {
  const current = parseBatchRevision(await storage.getItemAsync(key));
  const revisions = await batchRevisions(key, storage);
  if (current && !revisions.some(item => item.revision === current.revision)) revisions.push(current);
  for (const item of revisions) for (let i = 0; i < item.count; i++) await storage.deleteItemAsync(key + '-' + item.revision + '-' + i);
  await storage.deleteItemAsync(key + '-revisions');
  await storage.deleteItemAsync(key);
}
