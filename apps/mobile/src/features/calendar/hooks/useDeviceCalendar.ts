import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { calendarOwnerStorage } from '../services/calendar-owner-storage';
import { useAuth } from '../../auth/context/AuthProvider';
import { deviceCalendar, deviceError, type DeviceCalendar } from '../services/device-calendar';
import type { CalendarDelete, CalendarItem, CalendarWrite } from '../services/calendar-api';
import { calendarRange, weekDates } from '../model/calendar-model';
import type { CalendarColor } from '../model/calendar-options';
import { nativeVisible, readCalendars, restoreSelection, sameCalendar, validateSelection } from '../model/device-selection';
import { batchComplete, commonColors, newCreateBatch, runCreateBatch, type CreateBatch } from '../model/device-create-batch';
import { deviceBatchStore, deviceEditStore } from '../services/device-batch-store';
import { eventLinks } from '../services/event-links';
import { editComplete, newEditBatch, runEditBatch, sameLink, type EditBatch, type EventLink, type LinkedCopy } from '../model/linked-edit';
import type { CalendarDraft } from '../model/calendar-model';
import { randomUUID } from 'expo-crypto';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { appTimezone } from '../../../shared/preferences/timezone';

export function useDeviceCalendar(selected: string, enabled: boolean) {
  const { user } = useAuth(), focused = useIsFocused(), owner = user?.id || 'none';
  const SecureStore = calendarOwnerStorage(owner);
  const { effectiveTimezone } = usePreferences();
  const [binding, setBinding] = useState<DeviceCalendar | null>(null), [options, setOptions] = useState<DeviceCalendar[]>([]);
  const [bindings, setBindings] = useState<DeviceCalendar[]>([]);
  const [viewMode, setViewMode] = useState<'all' | 'filtered'>('all'), [linked, setLinked] = useState(false);
  const viewConfig = useRef({ mode: viewMode, linked }); viewConfig.current = { mode: viewMode, linked };
  const [configurationVersion, setConfigurationVersion] = useState(0);
  const [discoverySnapshot, setDiscoverySnapshot] = useState<string | null>(null);
  const [readErrors, setReadErrors] = useState<{ calendar: DeviceCalendar; code: string }[]>([]);
  const [events, setEvents] = useState<CalendarItem[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null), [restored, setRestored] = useState(false);
  const [manualEpoch, setManualEpoch] = useState<number | null>(null);
  const [createBatch, setCreateBatch] = useState<CreateBatch | null>(null), [batchRestored, setBatchRestored] = useState(false);
  const batchOwner = useRef<string | null>(null);
  const [links, setLinks] = useState<{ owner: string; groups: EventLink[][] }>({ owner: '', groups: [] });
  const [editBatch, setEditBatch] = useState<EditBatch | null>(null);
  const [colors, setColors] = useState<CalendarColor[]>([]), [colorError, setColorError] = useState(false), [colorsLoading, setColorsLoading] = useState(false);
  const epoch = useRef(0), locked = useRef(false), alive = useRef(true);
  const paletteRequest = useRef(0);
  const catalogRequest = useRef(0);
  const storageRevision = useRef(0);
  const key = `lens-device-calendar-${owner}`;
  const current = useRef({ selected, binding, bindings, enabled, focused, owner }); current.current = { selected, binding, bindings, enabled, focused, owner };
  // A permission activity invalidates reads, not the user's selected calendar.
  // Keep a separate revision so changing away and back still invalidates a write.
  const selectionKey = JSON.stringify(bindings.map(item => [item.id, item.identity]));
  const catalogKey = JSON.stringify(options.map(item => [item.id, item.identity, item.writable, item.timezone, item.visible, item.syncEvents]));
  const discoveryDataKey = JSON.stringify([owner, enabled, linked, weekDates(selected)[0], configurationVersion, effectiveTimezone]);
  const sourceKey = JSON.stringify([owner, enabled, focused, selectionKey, binding?.id, configurationVersion, catalogKey, effectiveTimezone]);
  const sourceRevision = useRef({ key: sourceKey, value: 0 });
  if (sourceRevision.current.key !== sourceKey) sourceRevision.current = { key: sourceKey, value: sourceRevision.current.value + 1 };
  // A background catalog refresh is output, not a change of the user's discovery intent.
  // Mutations retain the stricter sourceRevision, including the available catalog.
  const discoveryKey = JSON.stringify([owner, enabled, focused, configurationVersion, effectiveTimezone]);
  const discoveryRevision = useRef({ key: discoveryKey, value: 0 });
  if (discoveryRevision.current.key !== discoveryKey) discoveryRevision.current = { key: discoveryKey, value: discoveryRevision.current.value + 1 };
  const ownerRef = useRef(owner); ownerRef.current = owner;
  useEffect(() => { alive.current = true; return () => { alive.current = false; epoch.current++; }; }, []);
  useEffect(() => {
    const restoreVersion = ++storageRevision.current;
    ++epoch.current; setLinked(false); setViewMode('all'); setBinding(null); setBindings([]); setReadErrors([]); setEvents([]); setOptions([]); setColors([]); setError(null); setRestored(false);
    void SecureStore.getItemAsync(key).then(value => {
      if (alive.current && ownerRef.current === owner && restoreVersion === storageRevision.current) {
        if (value) {
          const saved = restoreSelection(value);
          // v2 persisted multi-selection was an explicit filter; preserve it on upgrade.
          setLinked(true); setViewMode(saved.viewMode || (JSON.parse(value).version === 2 ? 'filtered' : 'all'));
          setBindings(saved.calendars); setBinding(saved.calendars.find(item => item.id === saved.destinationId) || null);
        }
        setRestored(true);
      }
    }).catch(() => { if (alive.current && ownerRef.current === owner && restoreVersion === storageRevision.current) { setError('DEVICE_CALENDAR_STORAGE_FAILED'); setRestored(true); } });
  }, [key]);
  useEffect(() => {
    let cancelled = false; batchOwner.current = null; setCreateBatch(null); setBatchRestored(false);
    void deviceBatchStore(owner).load().then(value => {
      if (!cancelled && ownerRef.current === owner) { batchOwner.current = owner; setCreateBatch(value); setBatchRestored(true); void linkBatch(value); }
    }).catch(() => { if (!cancelled && ownerRef.current === owner) setError('DEVICE_CALENDAR_STORAGE_FAILED'); });
    return () => { cancelled = true; };
  }, [owner]);
  const linkTurn = useRef(0);
  /** A failed link update only hides the "also update" choice; it never affects a saved event. */
  const changeLinks = async (change?: (store: ReturnType<typeof eventLinks>) => Promise<void>) => {
    const turn = ++linkTurn.current, store = eventLinks(owner);
    try { await change?.(store); const groups = await store.load(); if (alive.current && ownerRef.current === owner && turn === linkTurn.current) setLinks({ owner, groups }); } catch { /* Restored on the next start. */ }
  };
  const linkBatch = async (batch: CreateBatch | null) => {
    const saved = batch?.children.flatMap(child => child.state === 'done' && child.eventId ? [{ calendarId: child.calendar.id, identity: child.calendar.identity, eventId: child.eventId }] : []) || [];
    if (saved.length > 1) await changeLinks(store => store.add(saved));
  };
  useEffect(() => {
    let cancelled = false; setEditBatch(null); setLinks({ owner: '', groups: [] });
    if (owner === 'none') return;
    void changeLinks();
    void deviceEditStore(owner).load().then(value => { if (!cancelled && ownerRef.current === owner) setEditBatch(value); })
      .catch(() => { if (!cancelled && ownerRef.current === owner) setError('DEVICE_CALENDAR_STORAGE_FAILED'); });
    return () => { cancelled = true; };
  }, [owner]);
  const run = async <T,>(action: (ticket: number) => Promise<T>): Promise<T | undefined> => {
    if (locked.current) return; locked.current = true; const ticket = epoch.current; setBusy(true); setError(null);
    try { return await action(ticket); } catch (cause) { if (alive.current && ticket === epoch.current) { const code = deviceError(cause); if (code === 'DEVICE_CALENDAR_PERMISSION_REQUIRED') setEvents([]); setError(code); } }
    finally { locked.current = false; if (alive.current) setBusy(false); }
  };
  const load = async () => {
    const state = current.current, ticket = epoch.current;
    if (!viewConfig.current.linked || !state.enabled || !state.focused || AppState.currentState !== 'active') return;
    const available = await deviceCalendar.calendars();
    if (!alive.current || ticket !== epoch.current || current.current.owner !== state.owner || !current.current.enabled || !current.current.focused) return;
    const selectedCalendars = viewConfig.current.mode === 'all' ? available.filter(nativeVisible) : state.bindings.flatMap(item => {
      const fresh = available.find(option => sameCalendar(option, item)); return fresh ? [fresh] : [];
    });
    setOptions(available);
    const range = calendarRange(state.selected);
    const results = await readCalendars(selectedCalendars, item => deviceCalendar.events(item.id, range.startDate, range.endDate, item.identity));
    if (!alive.current || ticket !== epoch.current || current.current.owner !== state.owner || !current.current.enabled) return;
    const failures: { calendar: DeviceCalendar; code: string }[] = [], merged: CalendarItem[] = [];
    const refreshed = [...selectedCalendars];
    for (const result of results) {
      if ('error' in result) { failures.push({ calendar: result.calendar, code: deviceError(result.error) }); continue; }
      if (!sameCalendar(result.calendar, result.value.calendar)) { failures.push({ calendar: result.calendar, code: 'DEVICE_CALENDAR_SOURCE_CHANGED' }); continue; }
      const origin = result.value.calendar;
      refreshed[refreshed.findIndex(item => sameCalendar(item, origin))] = origin;
      merged.push(...result.value.items.map(item => ({ ...item, id: `${origin.id}:${origin.identity}:${item.id}`, deviceCalendar: origin, editable: origin.writable && item.editable })));
    }
    current.current = { ...current.current, bindings: refreshed };
    setBindings(refreshed);
    setBinding(state.binding ? refreshed.find(item => sameCalendar(item, state.binding!)) || null : null);
    setDiscoverySnapshot(discoveryDataKey);
    setEvents(merged); setReadErrors(failures);
    if (results.length && failures.length === results.length) setError(failures[0]?.code || 'DEVICE_CALENDAR_UNAVAILABLE');
    else setUpdatedAt(new Date().toISOString());
    return failures.length === 0;
  };
  const refresh = async () => {
    if (locked.current) return;
    const ticket = epoch.current; setManualEpoch(ticket);
    try { return await run(() => load()); } finally { if (alive.current) setManualEpoch(null); }
  };
  const prepareMutation = async (input: CalendarWrite | CalendarDelete, creationTargets?: DeviceCalendar[]) => {
    const state = current.current, revision = sourceRevision.current.value, zone = appTimezone();
    const unchanged = () => alive.current && sourceRevision.current.value === revision &&
      appTimezone() === zone &&
      current.current.owner === state.owner && current.current.enabled && current.current.focused &&
      current.current.binding?.id === state.binding?.id && current.current.binding?.identity === state.binding?.identity;
    // Only the confirmed frozen create batch may use newly discovered destinations.
    // Existing edits/deletes remain restricted to their watched event origin.
    const target = (creationTargets || state.bindings).find(item => item.id === input.calendarId && item.identity === input.deviceIdentity);
    if (!state.enabled || !state.focused || !target || !input.confirmed || !unchanged()) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
    if (!target.writable) throw new Error('DEVICE_CALENDAR_READ_ONLY');
    await deviceCalendar.permission(true, true);
    if (!unchanged()) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
    if (AppState.currentState !== 'active') throw new Error('DEVICE_CALENDAR_APP_INACTIVE');
    // Only the read epoch may have changed while the system requested permission.
    return epoch.current;
  };
  const week = weekDates(selected)[0];
  useEffect(() => { setEvents([]); setUpdatedAt(null); }, [enabled, restored, linked, configurationVersion, week, owner, effectiveTimezone]);
  useEffect(() => {
    ++epoch.current;
    if (!enabled || !focused || !restored || !linked) return;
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
  }, [enabled, focused, restored, linked, configurationVersion, week, owner, effectiveTimezone]);
  const saveSelection = (items: DeviceCalendar[], destinationId: string | null, mode: 'all' | 'filtered' = 'filtered') => run(async ticket => {
    const available = await deviceCalendar.calendars();
    const fresh = { ...validateSelection(items, destinationId, available), viewMode: mode };
    if (ticket !== epoch.current || ownerRef.current !== owner) return;
    ++storageRevision.current;
    await SecureStore.setItemAsync(key, JSON.stringify(fresh));
    if (ticket !== epoch.current || ownerRef.current !== owner) return;
    ++epoch.current; setLinked(true); setViewMode(mode); setConfigurationVersion(value => value + 1); setRestored(true); setBindings(fresh.calendars); setBinding(fresh.calendars.find(item => item.id === fresh.destinationId) || null); setEvents([]); setReadErrors([]); setColors([]);
    return fresh;
  });
  const createCopies = (draft?: CalendarDraft, targets?: DeviceCalendar[]) => run(async () => {
    if (!batchRestored || batchOwner.current !== owner) throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
    const state = current.current, revision = sourceRevision.current.value, confirmedZone = appTimezone();
    const guard = () => {
      if (appTimezone() !== confirmedZone) throw new Error('DEVICE_CALENDAR_TIMEZONE_CHANGED');
      if (owner === 'none' || !alive.current || ownerRef.current !== owner || sourceRevision.current.value !== revision || !current.current.enabled || !current.current.focused || AppState.currentState !== 'active') throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
    };
    const store = deviceBatchStore(owner);
    let batch = await store.load(); guard();
    if (draft && targets) {
      if (batch && !batchComplete(batch)) throw new Error('DEVICE_CALENDAR_OPERATION_PENDING');
      setCreateBatch(null);
      if (targets.some(item => ![...options, ...state.bindings].some(option => sameCalendar(option, item) && option.writable))) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
      const palettes = draft.colorKey == null ? targets.map(() => []) : await Promise.all(targets.map(item => deviceCalendar.colors(item.id, item.identity)));
      guard(); batch = newCreateBatch(owner, draft, targets, palettes, randomUUID);
      try { await store.save(batch); }
      catch (cause) {
        const recovered = await store.load().catch(() => null);
        if (recovered?.id === batch.id && alive.current && ownerRef.current === owner) setCreateBatch(recovered);
        throw new Error('DEVICE_CALENDAR_STORAGE_FAILED');
      }
      guard(); setCreateBatch(batch);
    }
    if (!batch || batch.owner !== owner) throw new Error('DEVICE_CALENDAR_SELECTION_REQUIRED');
    const confirmedTargets = batch.children.map(child => child.calendar);
    try {
      const result = await runCreateBatch(batch, store, {
        guard,
        preflight: async input => { await prepareMutation(input, confirmedTargets); guard(); return deviceCalendar.preflightCreate(owner, input); },
        write: async input => { guard(); return deviceCalendar.write(owner, input, guard); },
        status: async input => { await prepareMutation(input, confirmedTargets); guard(); return deviceCalendar.createStatus(owner, input); },
      }, value => { if (alive.current && ownerRef.current === owner) setCreateBatch(value); });
      await linkBatch(result);
      guard();
      const joined = [...current.current.bindings];
      for (const child of result.children.filter(item => item.state === 'done')) {
        const existing = joined.find(item => item.id === child.calendar.id);
        if (existing && !sameCalendar(existing, child.calendar)) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
        if (!existing) joined.push(child.calendar);
      }
      if (joined.length !== current.current.bindings.length) {
        const destinationId = current.current.binding?.id || null;
        await SecureStore.setItemAsync(key, JSON.stringify({ version: 2, calendars: joined, destinationId, viewMode: viewConfig.current.mode })); guard();
        ++storageRevision.current;
        current.current = { ...current.current, bindings: joined };
        setBindings(joined);
      }
      return result;
    } finally { if (alive.current && ownerRef.current === owner && current.current.enabled) await load().catch(() => {}); }
  });
  /** Starts an edit of the opened event and its copies, or resumes the stored one when called without input. */
  const updateCopies = (input?: CalendarWrite, original?: CalendarItem, copies?: LinkedCopy[], rgb?: string) => run(async () => {
    const state = current.current, revision = sourceRevision.current.value, zone = appTimezone();
    const mine = () => alive.current && ownerRef.current === owner;
    const guard = () => {
      if (appTimezone() !== zone) throw new Error('DEVICE_CALENDAR_TIMEZONE_CHANGED');
      if (owner === 'none' || !mine() || sourceRevision.current.value !== revision || !current.current.enabled || !current.current.focused || AppState.currentState !== 'active') throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
    };
    const store = deviceEditStore(owner), stored = await store.load(); guard();
    let batch = stored;
    if (input && original && copies) {
      if (stored) throw new Error('DEVICE_CALENDAR_OPERATION_PENDING');
      const opened = state.bindings.find(item => item.id === input.calendarId && item.identity === input.deviceIdentity);
      if (!opened) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
      batch = newEditBatch(owner, input, original, opened, copies, randomUUID, rgb);
    }
    if (!batch) throw new Error('DEVICE_CALENDAR_SELECTION_REQUIRED');
    const available = await deviceCalendar.calendars(); guard();
    // Write access may have changed since the link or the stored edit was made.
    for (const child of batch.children) child.calendar = available.find(item => sameCalendar(item, child.calendar)) || child.calendar;
    const targets = batch.children.map(child => child.calendar), first = batch.children[0];
    const publish = (value: EditBatch | null) => { if (mine()) setEditBatch(value); };
    try {
      await runEditBatch(batch, store, { guard, zone: appTimezone, uuid: randomUUID,
        inspect: (item, id) => deviceCalendar.inspect(item.id, item.identity, id),
        colors: item => deviceCalendar.colors(item.id, item.identity),
        write: async value => { await prepareMutation(value, targets); guard(); return deviceCalendar.write(owner, value, guard); },
      }, publish);
    } catch (cause) {
      // Nothing was sent: the form stays open with its values.
      if (input && first.state === 'pending') { await store.clear().catch(() => undefined); publish(null); throw cause; }
      if (mine()) setError(deviceError(cause));
    }
    const rejected = Boolean(input) && ['failed', 'skipped'].includes(first.state);
    if (rejected || editComplete(batch)) await store.clear().catch(() => undefined);
    const gone = batch.children.filter(child => child.error === 'DEVICE_CALENDAR_REMOVED');
    if (gone.length) await changeLinks(value => value.remove(gone.map(child => ({ calendarId: child.calendar.id, identity: child.calendar.identity, eventId: child.eventId }))));
    if (rejected) { publish(null); return { saved: false as const, error: first.error || 'DEVICE_CALENDAR_UNAVAILABLE' }; }
    const result: EditBatch = JSON.parse(JSON.stringify(batch));
    publish(result);
    if (mine() && current.current.enabled) await load().catch(() => {});
    return { saved: true as const, batch: result };
  });
  /** Other copies of this event that Lens saved, matched by stored provider IDs only. */
  const linkedCopies = (event: CalendarItem) => {
    const origin = event.deviceCalendar, eventId = event.recurringEventId || event.nativeId;
    const group = origin && eventId && links.owner === owner ? links.groups.find(items => items.some(link => sameLink(link, { calendarId: origin.id, identity: origin.identity, eventId }))) : undefined;
    const others = group?.filter(link => link.calendarId !== origin!.id) || [], known = [...options, ...bindings];
    const copies = others.flatMap((link): LinkedCopy[] => { const calendar = known.find(item => item.id === link.calendarId && item.identity === link.identity); return calendar ? [{ calendar, eventId: link.eventId }] : []; });
    return { copies, missing: others.length - copies.length };
  };
  return { ownerKey: owner, linked, linkedCopies, updateCopies, editBatch: editBatch?.owner === owner ? editBatch : null,
    finishEditBatch: () => run(async () => { await deviceEditStore(owner).clear(); if (alive.current && ownerRef.current === owner) setEditBatch(null); return true; }), viewMode, binding, bindings, readErrors, options, events, discoveryEvents: discoverySnapshot === discoveryDataKey ? events : [], discoveryReady: discoverySnapshot === discoveryDataKey, busy, colors, colorError, colorsLoading,
    createBatch: createBatch?.owner === owner ? createBatch : null, batchRestored: batchRestored && batchOwner.current === owner, createCopies,
    finishCreateBatch: () => run(async () => {
      await deviceBatchStore(owner).clear();
      if (alive.current && ownerRef.current === owner) setCreateBatch(null);
      return true;
    }),
    createColors: async (targets: DeviceCalendar[]) => {
      const revision = sourceRevision.current.value;
      if (!current.current.enabled || !current.current.focused || ownerRef.current !== owner || owner === 'none') throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
      if (!targets.length) return [];
      if (targets.some(item => ![...options, ...current.current.bindings].some(option => sameCalendar(option, item) && option.writable))) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
      const palettes = await readCalendars(targets, item => deviceCalendar.colors(item.id, item.identity));
      if (!alive.current || revision !== sourceRevision.current.value || palettes.some(result => 'error' in result)) throw new Error('DEVICE_CALENDAR_SOURCE_CHANGED');
      return commonColors(palettes.map(result => 'value' in result ? result.value : []));
    },
    saveSelection,
    loadColors: async (target?: DeviceCalendar | null) => {
      const request = ++paletteRequest.current;
      const state = current.current, revision = sourceRevision.current.value, item = target === undefined ? state.binding : target;
      if (!item || !state.bindings.some(option => sameCalendar(option, item)) || !state.enabled || !state.focused) { setColors([]); setColorsLoading(false); return; }
      setColorsLoading(true); setColorError(false);
      setColors([]);
      try { const value = await deviceCalendar.colors(item.id, item.identity); if (alive.current && request === paletteRequest.current && revision === sourceRevision.current.value) setColors(value); }
      catch { if (alive.current && request === paletteRequest.current && revision === sourceRevision.current.value) setColorError(true); }
      finally { if (alive.current && request === paletteRequest.current && revision === sourceRevision.current.value) setColorsLoading(false); }
    },
    inspectEvent: (id: string, target?: DeviceCalendar) => run(async () => {
      const state = current.current, revision = sourceRevision.current.value, item = target || state.binding;
      if (!item || !state.bindings.some(option => sameCalendar(option, item)) || !state.enabled || !state.focused) return;
      const value = await deviceCalendar.inspect(item.id, item.identity, id);
      if (alive.current && revision === sourceRevision.current.value) return { ...value, deviceCalendar: item };
    }),
    refreshing: manualEpoch !== null && manualEpoch === epoch.current && enabled && focused, error, updatedAt, restored, refresh,
    showCalendars: async () => {
      // Discovery is also used while explicitly switching from Google to device mode.
      if (!current.current.focused || ownerRef.current !== owner || owner === 'none') return;
      const request = ++catalogRequest.current, revision = discoveryRevision.current.value;
      try {
        const items = await deviceCalendar.calendars(true);
        if (!alive.current || request !== catalogRequest.current || revision !== discoveryRevision.current.value || !current.current.focused) return;
        setOptions(items); return items;
      } catch (cause) {
        if (alive.current && request === catalogRequest.current && revision === discoveryRevision.current.value) setError(deviceError(cause));
      }
    },
    select: async (item: DeviceCalendar) => { const saved = await saveSelection([item], item.writable ? item.id : null, 'all'); return saved?.calendars[0]; },
    disconnect: () => run(async () => { ++storageRevision.current; const ticket = ++epoch.current; await SecureStore.deleteItemAsync(key); if (alive.current && ticket === epoch.current && ownerRef.current === owner) { setLinked(false); setViewMode('all'); setRestored(true); setBinding(null); setBindings([]); setReadErrors([]); setColors([]); setEvents([]); setOptions([]); setUpdatedAt(null); return true; } }),
    remove: (input: CalendarDelete) => run(async ticket => {
      try {
        ticket = await prepareMutation(input);
        await deviceCalendar.remove(owner, input);
        if (input.scope !== 'instance' && input.deviceIdentity) void changeLinks(store => store.remove([{ calendarId: input.calendarId, identity: input.deviceIdentity!, eventId: input.eventId }]));
        if (ticket !== epoch.current || ownerRef.current !== owner || !current.current.enabled) return;
        setEvents(previous => previous.filter(event => event.deviceCalendar?.id !== input.calendarId || (input.scope === 'instance' ? event.originalStartTime !== input.originalStartTime || event.nativeId !== input.eventId : event.nativeId !== input.eventId && event.recurringEventId !== input.eventId)));
        try { await load(); } catch (cause) { if (ticket === epoch.current) setError(deviceError(cause)); }
        return { saved: true as const };
      } catch (cause) { const code = deviceError(cause); if (ticket === epoch.current) setError(code); return { saved: false as const, error: code }; }
    }),
    submit: (input: CalendarWrite) => run(async ticket => {
      try {
        ticket = await prepareMutation(input);
        const result = await deviceCalendar.write(owner, input);
        if (ticket !== epoch.current || ownerRef.current !== owner || !current.current.enabled) return;
        try { await load(); }
        catch (cause) { if (alive.current && ticket === epoch.current) setError(deviceError(cause)); }
        return { saved: true as const, ...(result?.reminderUnconfirmed ? { reminderUnconfirmed: true } : {}) };
      } catch (cause) {
        const code = deviceError(cause);
        if (alive.current && ticket === epoch.current) setError(code);
        return { saved: false as const, error: code };
      }
    }),
  };
}
