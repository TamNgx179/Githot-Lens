import { randomUUID } from 'expo-crypto';
import type { BatchStore, CreateBatch } from '../model/device-create-batch';
import { canonicalTimezone } from '../../../shared/preferences/timezone';
import { calendarOwnerStorage, calendarOwnerTransaction } from './calendar-owner-storage';
import { batchStorageKey, batchRevisions, parseBatchRevision, eraseStoredBatch, type BatchStorage } from './batch-storage-cleanup';

type Storage = BatchStorage;
/** Immutable, small encrypted chunks; publishing one pointer commits a complete snapshot. */
export function deviceBatchStore(owner: string, storage?: Storage, uuid = randomUUID): BatchStore {
  if (!storage) return {
    save: batch => calendarOwnerTransaction(owner, scoped => deviceBatchStore(owner, scoped, uuid).save(batch)),
    load: () => deviceBatchStore(owner, calendarOwnerStorage(owner), uuid).load(),
    clear: () => calendarOwnerTransaction(owner, scoped => deviceBatchStore(owner, scoped, uuid).clear()),
  };
  const key = batchStorageKey(owner);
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
      const batch: CreateBatch = JSON.parse(raw);
      if (batch.version !== 1 || batch.owner !== owner || !batch.id || !Number.isFinite(batch.createdAt) || !Array.isArray(batch.children) || !batch.children.length || batch.children.length > 100 ||
        new Set(batch.children.map(child => child.input?.clientRequestId)).size !== batch.children.length || batch.children.some(child =>
          !child.calendar?.writable || child.input?.calendarId !== child.calendar.id || child.input?.deviceIdentity !== child.calendar.identity ||
          !canonicalTimezone(child.input?.timezone) || child.input?.confirmed !== true || child.input?.eventId !== undefined ||
          !/^[a-f\d-]{36}$/i.test(child.input?.clientRequestId) || !['pending', 'sending', 'done', 'failed', 'unknown'].includes(child.state))) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
      return batch;
    },
    async clear() { await eraseStoredBatch(owner, storage); },
  };
}
