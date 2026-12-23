import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import * as SecureStore from 'expo-secure-store';
import { deviceBatchStore } from './device-batch-store';
import { editStorageKey, eraseStoredBatch } from './batch-storage-cleanup';
import { eventLinkKeys } from './event-links';
import { eraseCalendarOwner } from './calendar-owner-storage';

/** Lens metadata only; never calls CalendarContract or requests Calendar permissions. */
export async function cleanupCalendarOwner(owner: string): Promise<void> {
  await eraseCalendarOwner(owner, async () => {
    let requests: string[] = [];
    try { requests = (await deviceBatchStore(owner, SecureStore).load())?.children.map(child => child.input.clientRequestId) || []; }
    catch { /* The rebuilt native adapter also erases exact owner batch keys when the old index is corrupt. */ }
    if (Platform.OS === 'android') {
      const native = requireOptionalNativeModule<{ clearCalendarOwner(owner: string, requests: string[]): Promise<unknown> }>('LensCalendar');
      if (!native?.clearCalendarOwner) throw new Error('DEVICE_CALENDAR_REBUILD_REQUIRED');
      await native.clearCalendarOwner(owner, requests);
    }
    await eraseStoredBatch(owner, SecureStore);
    await eraseStoredBatch(owner, SecureStore, editStorageKey(owner));
    for (const key of eventLinkKeys(owner)) await SecureStore.deleteItemAsync(key);
    for (const prefix of ['lens-calendar-operation-', 'lens-calendar-source-', 'lens-device-calendar-', 'lens-zalo-drafts-']) {
      await SecureStore.deleteItemAsync(prefix + owner);
    }
  });
}
