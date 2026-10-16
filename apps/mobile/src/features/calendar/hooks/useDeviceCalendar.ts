import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from '../../auth/context/AuthProvider';
import { deviceCalendar, deviceError, type DeviceCalendar } from '../services/device-calendar';
import type { CalendarDelete, CalendarItem, CalendarWrite } from '../services/calendar-api';
import { calendarRange, weekDates } from '../model/calendar-model';

export function useDeviceCalendar(selected: string, enabled: boolean) {
  const { user } = useAuth(), focused = useIsFocused(), owner = user?.id || 'none';
  const [binding, setBinding] = useState<DeviceCalendar | null>(null), [options, setOptions] = useState<DeviceCalendar[]>([]);
  const [events, setEvents] = useState<CalendarItem[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null), [restored, setRestored] = useState(false);
  const [manualEpoch, setManualEpoch] = useState<number | null>(null);
  const epoch = useRef(0), locked = useRef(false), alive = useRef(true);
  const key = `lens-device-calendar-${owner}`;
  const current = useRef({ selected, binding, enabled, focused, owner }); current.current = { selected, binding, enabled, focused, owner };
  // A permission activity invalidates reads, not the user's selected calendar.
  // Keep a separate revision so changing away and back still invalidates a write.
  const sourceKey = JSON.stringify([owner, enabled, focused, binding?.id, binding?.identity]);
  const sourceRevision = useRef({ key: sourceKey, value: 0 });
  if (sourceRevision.current.key !== sourceKey) sourceRevision.current = { key: sourceKey, value: sourceRevision.current.value + 1 };
  const ownerRef = useRef(owner); ownerRef.current = owner;
  useEffect(() => { alive.current = true; return () => { alive.current = false; epoch.current++; }; }, []);
  useEffect(() => {
    ++epoch.current; setBinding(null); setEvents([]); setOptions([]); setError(null); setRestored(false);
    void SecureStore.getItemAsync(key).then(value => {
      if (alive.current && ownerRef.current === owner) {
        if (value) { const item = JSON.parse(value); if (/^\d+$/.test(item.id) && /^[a-f0-9]{64}$/.test(item.identity)) setBinding(item); else setError('DEVICE_CALENDAR_SOURCE_CHANGED'); }
        setRestored(true);
      }
    }).catch(() => { if (ownerRef.current === owner) { setError('DEVICE_CALENDAR_STORAGE_FAILED'); setRestored(true); } });
  }, [key]);
  const run = async <T,>(action: (ticket: number) => Promise<T>): Promise<T | undefined> => {
    if (locked.current) return; locked.current = true; const ticket = epoch.current; setBusy(true); setError(null);
    try { return await action(ticket); } catch (cause) { if (alive.current && ticket === epoch.current) { setEvents([]); setError(deviceError(cause)); } }
    finally { locked.current = false; if (alive.current) setBusy(false); }
  };
  const load = async () => {
    const state = current.current, ticket = epoch.current;
    if (!state.binding || !state.enabled || !state.focused || AppState.currentState !== 'active') return;
    const range = calendarRange(state.selected);
    const result = await deviceCalendar.events(state.binding.id, range.startDate, range.endDate, state.binding.identity);
    if (!alive.current || ticket !== epoch.current || current.current.binding?.id !== state.binding.id) return;
    setBinding(result.calendar); setEvents(result.items); setUpdatedAt(new Date().toISOString());
  };
  const refresh = async () => {
    if (locked.current) return;
    const ticket = epoch.current; setManualEpoch(ticket);
    try { await run(() => load()); } finally { if (alive.current) setManualEpoch(null); }
  };
  const prepareMutation = async (input: CalendarWrite | CalendarDelete) => {
    const state = current.current, revision = sourceRevision.current.value;
    const unchanged = () => alive.current && sourceRevision.current.value === revision &&
      current.current.owner === state.owner && current.current.enabled && current.current.focused &&
      current.current.binding?.id === state.binding?.id && current.current.binding?.identity === state.binding?.identity;
    if (!state.enabled || !state.focused || !state.binding || state.binding.id !== input.calendarId ||
      state.binding.identity !== input.deviceIdentity || !input.confirmed || !unchanged()) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
    await deviceCalendar.permission(true, true);
    if (!unchanged()) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
    if (AppState.currentState !== 'active') throw new Error('DEVICE_CALENDAR_APP_INACTIVE');
    // Only the read epoch may have changed while the system requested permission.
    return epoch.current;
  };
  useEffect(() => {
    ++epoch.current; setEvents([]);
    if (!enabled || !focused || !binding) return;
    let timer: ReturnType<typeof setTimeout> | undefined, listener: { remove(): void } | undefined;
    let disposed = false, cycle = 0;
    const read = () => { if (disposed) return; if (locked.current) { timer = setTimeout(read, 500); return; } void run(() => load()); };
    const detach = () => { ++cycle; listener?.remove(); listener = undefined; if (timer) clearTimeout(timer); };
    const attach = async () => {
      const turn = cycle;
      try {
        await deviceCalendar.permission();
        if (disposed || turn !== cycle || !alive.current || !current.current.enabled || !current.current.focused || AppState.currentState !== 'active') return;
        listener = deviceCalendar.observe(() => { if (timer) clearTimeout(timer); timer = setTimeout(read, 500); }); read();
      } catch (cause) { if (!disposed && turn === cycle) { setEvents([]); setError(deviceError(cause)); } }
    };
    void attach();
    const subscription = AppState.addEventListener('change', state => { detach(); ++epoch.current; if (state === 'active') void attach(); });
    return () => { disposed = true; ++epoch.current; detach(); subscription.remove(); };
  }, [enabled, focused, binding?.id, weekDates(selected)[0], owner]);
  return { binding, options, events, busy, refreshing: manualEpoch !== null && manualEpoch === epoch.current && enabled && focused, error, updatedAt, restored, refresh,
    showCalendars: () => run(async ticket => { const items = await deviceCalendar.calendars(true); if (ticket === epoch.current) setOptions(items); }),
    select: (item: DeviceCalendar) => run(async ticket => {
      const items = await deviceCalendar.calendars(); const fresh = items.find(option => option.id === item.id);
      if (!fresh) throw new Error('DEVICE_CALENDAR_REMOVED');
      if (ticket !== epoch.current) return;
      await SecureStore.setItemAsync(key, JSON.stringify(fresh));
      if (ticket === epoch.current) { ++epoch.current; setBinding(fresh); setEvents([]); return fresh; }
    }),
    disconnect: () => run(async () => { ++epoch.current; await SecureStore.deleteItemAsync(key); if (alive.current) { setBinding(null); setEvents([]); setOptions([]); setUpdatedAt(null); } return true; }),
    remove: (input: CalendarDelete) => run(async ticket => {
      try {
        ticket = await prepareMutation(input);
        await deviceCalendar.remove(owner, input);
        if (ticket !== epoch.current || ownerRef.current !== owner || !current.current.enabled) return;
        setEvents(previous => previous.filter(event => event.nativeId !== input.eventId));
        try { await load(); } catch (cause) { if (ticket === epoch.current) setError(deviceError(cause)); }
        return { saved: true as const };
      } catch (cause) { const code = deviceError(cause); if (ticket === epoch.current) setError(code); return { saved: false as const, error: code }; }
    }),
    submit: (input: CalendarWrite) => run(async ticket => {
      try {
        ticket = await prepareMutation(input);
        await deviceCalendar.write(owner, input);
        if (ticket !== epoch.current || ownerRef.current !== owner || !current.current.enabled) return;
        try { await load(); }
        catch (cause) { if (alive.current && ticket === epoch.current) setError(deviceError(cause)); }
        return { saved: true as const };
      } catch (cause) {
        const code = deviceError(cause);
        if (alive.current && ticket === epoch.current) setError(code);
        return { saved: false as const, error: code };
      }
    }),
  };
}
