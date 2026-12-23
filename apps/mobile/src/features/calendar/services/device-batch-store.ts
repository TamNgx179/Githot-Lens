import { randomUUID } from 'expo-crypto';
import type { BatchStore, CreateBatch } from '../model/device-create-batch';
import type { EditBatch } from '../model/linked-edit';
import { canonicalTimezone } from '../../../shared/preferences/timezone';
import { calendarOwnerStorage, calendarOwnerTransaction } from './calendar-owner-storage';
import { batchStorageKey, editStorageKey, batchRevisions, parseBatchRevision, eraseStoredBatch, type BatchStorage } from './batch-storage-cleanup';

type Storage = BatchStorage;
type Snapshots<T> = { save(batch: T): Promise<void>; load(): Promise<T | null>; clear(): Promise<void> };
const uuidText = /^[a-f\d-]{36}$/i;
const validCreate = (batch: CreateBatch) => Array.isArray(batch.children) && batch.children.length > 0 && batch.children.length <= 100 &&
  new Set(batch.children.map(child => child.input?.clientRequestId)).size === batch.children.length && batch.children.every(child =>
    child.calendar?.writable && child.input?.calendarId === child.calendar.id && child.input.deviceIdentity === child.calendar.identity &&
    canonicalTimezone(child.input.timezone) && child.input.confirmed === true && child.input.eventId === undefined &&
    uuidText.test(child.input.clientRequestId) && ['pending', 'sending', 'done', 'failed', 'unknown'].includes(child.state));
const validEdit = (batch: EditBatch) => typeof batch.original === 'string' && Array.isArray(batch.children) && batch.children.length > 1 && batch.children.length <= 100 && Boolean(batch.children[0].input) &&
  batch.children.every(child => child.calendar && /^\d{1,18}$/.test(child.eventId) && ['pending', 'sending', 'done', 'failed', 'unknown', 'skipped'].includes(child.state) &&
    (!['sending', 'unknown'].includes(child.state) || child.input) && (!child.input || child.input.confirmed === true && child.input.calendarId === child.calendar.id &&
      child.input.deviceIdentity === child.calendar.identity && child.input.eventId === child.eventId && uuidText.test(child.input.clientRequestId)));
export const deviceBatchStore = (owner: string, storage?: Storage, uuid = randomUUID): BatchStore => snapshotStore<CreateBatch>(owner, batchStorageKey(owner), validCreate, storage, uuid);
/** Progress of an edit that updates several copies; kept only until every copy has a final result. */
export const deviceEditStore = (owner: string, storage?: Storage, uuid = randomUUID) => snapshotStore<EditBatch>(owner, editStorageKey(owner), validEdit, storage, uuid);

/** Immutable, small encrypted chunks; publishing one pointer commits a complete snapshot. */
function snapshotStore<T extends { version: 1; id: string; owner: string; createdAt: number }>(owner: string, key: string, valid: (batch: T) => unknown, storage: Storage | undefined, uuid: typeof randomUUID): Snapshots<T> {
  if (!storage) return {
    save: batch => calendarOwnerTransaction(owner, scoped => snapshotStore(owner, key, valid, scoped, uuid).save(batch)),
    load: () => snapshotStore(owner, key, valid, calendarOwnerStorage(owner), uuid).load(),
    clear: () => calendarOwnerTransaction(owner, scoped => snapshotStore(owner, key, valid, scoped, uuid).clear()),
  };
  const pointer = async () => {
    return parseBatchRevision(await storage.getItemAsync(key));
  };
  const cleanup = async (previous: { revision: string; count: number } | null) => {
    if (previous) for (let i = 0; i < previous.count; i++) await storage.deleteItemAsync(`${key}-${previous.revision}-${i}`);
  };
  return {
    async save(batch) {
      if (batch.owner !== owner) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
      const previous = await pointer(), revision = uuid(), points = Array.from(JSON.stringify(batch)), chunks: string[] = [];
      for (let i = 0; i < points.length; i += 350) chunks.push(points.slice(i, i + 350).join(''));
      if (chunks.length > 2000 || revision === previous?.revision) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
      const revisions = await batchRevisions(key, storage);
      if (previous && !revisions.some(item => item.revision === previous.revision)) revisions.push(previous);
      revisions.push({ revision, count: chunks.length });
      if (revisions.length > 12) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
      // Publish an erasure inventory before any chunk, including a write interrupted before its pointer.
      await storage.setItemAsync(key + '-revisions', JSON.stringify(revisions));
      for (let i = 0; i < chunks.length; i++) await storage.setItemAsync(`${key}-${revision}-${i}`, chunks[i]);
      await storage.setItemAsync(key, JSON.stringify({ revision, count: chunks.length }));
      await cleanup(previous);
      await storage.setItemAsync(key + '-revisions', JSON.stringify(revisions.filter(item => item.revision !== previous?.revision)));
    },
    async load() {
      const saved = await pointer(); if (!saved) return null;
      let raw = '';
      for (let i = 0; i < saved.count; i++) { const part = await storage.getItemAsync(`${key}-${saved.revision}-${i}`); if (part === null) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED'); raw += part; }
      const batch: T = JSON.parse(raw);
      if (batch.version !== 1 || batch.owner !== owner || !batch.id || !Number.isFinite(batch.createdAt) || !valid(batch)) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
      return batch;
    },
    async clear() { await eraseStoredBatch(owner, storage, key); },
  };
}
