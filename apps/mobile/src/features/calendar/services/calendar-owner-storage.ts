import * as SecureStore from 'expo-secure-store';

type Lane = { tail: Promise<unknown>; deleted: boolean };
const lanes = new Map<string, Lane>();
export const calendarOwnerToken = (owner: string) => Array.from(owner).map(char => char.codePointAt(0)!.toString(16)).join('-');
const fenceKey = (owner: string) => 'lens-calendar-deleted-' + calendarOwnerToken(owner);
const fenceValue = 'account-deleted-v1';
function lane(owner: string) {
  let value = lanes.get(owner);
  if (!value) { value = { tail: Promise.resolve(), deleted: false }; lanes.set(owner, value); }
  return value;
}
function serialize<T>(owner: string, action: () => Promise<T>): Promise<T> {
  const value = lane(owner), result = value.tail.then(action, action);
  value.tail = result.catch(() => undefined);
  return result;
}
/** Hooks and batch persistence share this lane so a delayed save cannot resurrect deleted metadata. */
export function calendarOwnerStorage(owner: string) {
  return {
    // Reads retain the hooks' existing epoch/version guards. A slow restore must not hold the write lane.
    getItemAsync: async (key: string) => lane(owner).deleted ? null : SecureStore.getItemAsync(key),
    setItemAsync: (key: string, payload: string) => serialize(owner, async () => {
      const value = lane(owner);
      if (value.deleted || await SecureStore.getItemAsync(fenceKey(owner)) === fenceValue) throw new Error('CALENDAR_OWNER_DELETED');
      await SecureStore.setItemAsync(key, payload);
    }),
    deleteItemAsync: (key: string) => serialize(owner, () => SecureStore.deleteItemAsync(key)),
  };
}
export function eraseCalendarOwner(owner: string, erase: () => Promise<void>) {
  // Stop even writes already queued before the erasure lane is entered.
  lane(owner).deleted = true;
  return serialize(owner, async () => {
    await SecureStore.setItemAsync(fenceKey(owner), fenceValue);
    await erase();
  });
}

/** A multi-chunk snapshot must hold the same lane for its entire inventory/chunks/pointer sequence. */
export function calendarOwnerTransaction<T>(owner: string, action: (storage: {
  getItemAsync(key: string): Promise<string | null>; setItemAsync(key: string, value: string): Promise<void>; deleteItemAsync(key: string): Promise<void>;
}) => Promise<T>): Promise<T> {
  return serialize(owner, async () => {
    const value = lane(owner);
    if (value.deleted || await SecureStore.getItemAsync(fenceKey(owner)) === fenceValue) throw new Error('CALENDAR_OWNER_DELETED');
    return action({
      getItemAsync: key => SecureStore.getItemAsync(key),
      setItemAsync: async (key, payload) => {
        if (value.deleted) throw new Error('CALENDAR_OWNER_DELETED');
        await SecureStore.setItemAsync(key, payload);
      },
      deleteItemAsync: key => SecureStore.deleteItemAsync(key),
    });
  });
}
