import * as SecureStore from 'expo-secure-store';
import { randomUUID } from 'expo-crypto';
import type { BatchStore, CreateBatch } from '../model/device-create-batch';
import { canonicalTimezone } from '../../../shared/preferences/timezone';

type Storage = Pick<typeof SecureStore, 'getItemAsync' | 'setItemAsync' | 'deleteItemAsync'>;
/** Immutable, small encrypted chunks; publishing one pointer commits a complete snapshot. */
export function deviceBatchStore(owner: string, storage: Storage = SecureStore, uuid = randomUUID): BatchStore {
  const key = `lens-create-batch-${Array.from(owner).map(char => char.codePointAt(0)!.toString(16)).join('-')}`;
  const pointer = async () => {
    const raw = await storage.getItemAsync(key);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (!/^[a-f\d-]{36}$/i.test(value.revision) || !Number.isInteger(value.count) || value.count < 1 || value.count > 2000) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
    return value as { revision: string; count: number };
  };
  const cleanup = async (previous: { revision: string; count: number } | null) => {
    if (previous) for (let i = 0; i < previous.count; i++) await storage.deleteItemAsync(`${key}-${previous.revision}-${i}`).catch(() => {});
  };
  return {
    async save(batch) {
      if (batch.owner !== owner) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
      const previous = await pointer(), revision = uuid(), points = Array.from(JSON.stringify(batch)), chunks: string[] = [];
      for (let i = 0; i < points.length; i += 350) chunks.push(points.slice(i, i + 350).join(''));
      if (chunks.length > 2000 || revision === previous?.revision) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
      for (let i = 0; i < chunks.length; i++) await storage.setItemAsync(`${key}-${revision}-${i}`, chunks[i]);
      await storage.setItemAsync(key, JSON.stringify({ revision, count: chunks.length }));
      await cleanup(previous);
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
    async clear() { const previous = await pointer(); await storage.deleteItemAsync(key); await cleanup(previous); },
  };
}
