import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { calendarOwnerStorage } from '../services/calendar-owner-storage';
import { useAuth } from '../../auth/context/AuthProvider';
import { calendarApi as api } from '../services/calendar-runtime';
import { authorizeCalendar, type CalendarItem, type CalendarMutation, type CalendarOperation, type CalendarOption, type CalendarStatus } from '../services/calendar-api';
import { calendarRange, weekDates } from '../model/calendar-model';
import type { CalendarColor } from '../model/calendar-options';
import { refreshGate } from '../model/refresh-policy';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { appTimezone, zonedParts } from '../../../shared/preferences/timezone';

export function useCalendar(selected: string, enabled = true) {
  const { manager, user } = useAuth(), focused = useIsFocused();
  const SecureStore = calendarOwnerStorage(user?.id || 'none');
  const { effectiveTimezone } = usePreferences();
  const discoveryKey = JSON.stringify([user?.id, enabled, weekDates(selected)[0], effectiveTimezone]);
  const [discoverySnapshot, setDiscoverySnapshot] = useState<{ key: string; calendarId: string | null; generation: number } | null>(null);
  const [status, setStatus] = useState<CalendarStatus | null>(null), [events, setEvents] = useState<CalendarItem[]>([]);
  const [options, setOptions] = useState<CalendarOption[]>([]), [page, setPage] = useState<string | null>(null);
  const [colors, setColors] = useState<CalendarColor[]>([]), [colorError, setColorError] = useState(false), [colorsLoading, setColorsLoading] = useState(false);
  type Notice = { scope: string; code: string; kind: 'read' | 'sync'; freshness: string | null };
  const [busy, setBusy] = useState(false), [actionNotice, setActionNotice] = useState<{ scope: string; code: string } | null>(null);
  const [readNotice, setReadNotice] = useState<Notice | null>(null), [operation, setOperation] = useState<CalendarOperation | null>(null);
  const alive = useRef(true), lock = useRef(false), polling = useRef(false), pending = useRef<CalendarMutation | null>(null);
  const receipts = useRef(new Map<string, { event: CalendarItem; owner: string; calendarId: string; generation: number; at: number }>());
  const deleted = useRef(new Map<string, { calendarId: string; generation: number }>());
  const [syncExpired, setSyncExpired] = useState('');
  const [syncCooldown, setSyncCooldown] = useState(false);
  const [manualFeedback, setManualFeedback] = useState<{ scope: string; id?: string } | null>(null);
  const [refreshReceipt, setRefreshReceipt] = useState<string | null>(null);
  const [connectionProgress, setConnectionProgress] = useState<{ scope: string; phase: 'starting' | 'choosing' | 'exchanging' | 'selecting' } | null>(null);
  const manualSync = useRef<{ scope: string; id: string; baseline: string | null } | null>(null);
  const currentDate = useRef(selected); currentDate.current = selected;
  const scope = `${user?.id}:${selected}:${enabled}:${focused}:${effectiveTimezone}`;
  const epoch = useRef({ scope, value: 0 });
  if (epoch.current.scope !== scope) epoch.current = { scope, value: epoch.current.value + 1 };
  const ticketScope = `${scope}:${epoch.current.value}`;
  const activeScope = useRef(ticketScope); activeScope.current = ticketScope;
  const actionKey = `${user?.id}:${enabled}`, actionEpoch = useRef({ key: actionKey, value: 0 });
  if (actionEpoch.current.key !== actionKey) actionEpoch.current = { key: actionKey, value: actionEpoch.current.value + 1 };
  const actionScope = `${actionKey}:${actionEpoch.current.value}`, activeActionScope = useRef(actionScope); activeActionScope.current = actionScope;
  const latestStatus = useRef(status); latestStatus.current = status;
  const clock = useRef({ status, at: performance.now() });
  const [, tick] = useState(0);
  const rememberStatus = (value: CalendarStatus) => {
    latestStatus.current = value; clock.current = { status: value, at: performance.now() }; setStatus(value);
  };
  const currentGate = () => refreshGate(latestStatus.current, clock.current.status === latestStatus.current ? performance.now() - clock.current.at : 0);
  const gate = currentGate();
  useEffect(() => {
    if (!enabled || !focused || !gate.remaining) return;
    const timer = setInterval(() => { tick(value => value + 1); if (!currentGate().remaining) clearInterval(timer); }, 1000);
    return () => clearInterval(timer);
  }, [enabled, focused, status]);
  const readSequence = useRef(0);
  const actionError = actionNotice?.scope === actionScope ? actionNotice.code : null;
  const readError = readNotice?.scope === ticketScope ? readNotice.code : null;
  const error = actionError || readError;
  const visible = useRef({ enabled, focused }); visible.current = { enabled, focused };
  const refreshQueued = useRef<boolean | null>(null), refreshLatest = useRef<(manual?: boolean) => Promise<void>>(async () => {});
  const cachedVersion = useRef('');
  const version = (value: CalendarStatus) => `${value.generation}:${value.calendarId}:${value.lastSyncedAt}:${value.status}`;
  const key = `lens-calendar-operation-${user?.id || 'none'}`;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    pending.current = null; receipts.current.clear(); deleted.current.clear(); cachedVersion.current = '';
    manualSync.current = null; setRefreshReceipt(null);
    setStatus(null); setEvents([]); setOperation(null); setOptions([]); setPage(null); setColors([]);
  }, [user?.id]);
  const codeOf = (cause: unknown) => (cause as { code?: string })?.code || 'CALENDAR_UNAVAILABLE';
  const fail = (cause: unknown, ticket = activeActionScope.current) => {
    if (alive.current && ticket === activeActionScope.current) setActionNotice({ scope: ticket, code: codeOf(cause) });
  };
  const failRead = (cause: unknown, ticket: string, kind: Notice['kind'] = 'read') => {
    if (alive.current && ticket === activeScope.current) setReadNotice({ scope: ticket, code: codeOf(cause), kind, freshness: latestStatus.current?.lastSyncedAt || null });
  };
  const recovered = (ticket: string, latest: CalendarStatus) => {
    if (!alive.current || ticket !== activeScope.current) return;
    setReadNotice(previous => previous?.scope === ticket && (previous.kind === 'read' ||
      Boolean(latest.lastSyncedAt && latest.lastSyncedAt !== previous.freshness && !latest.error)) ? null : previous);
  };
  const load = async () => {
    const ticket = activeScope.current;
    const result = await manager.authorized(token => api.events(token));
    if (alive.current && ticket === activeScope.current) {
      const items = [...result.items];
      for (const [id, receipt] of receipts.current) {
        if (receipt.owner !== user?.id || receipt.calendarId !== result.calendarId || receipt.generation !== result.generation) { receipts.current.delete(id); continue; }
        if (items.some(item => item.id === id && item.etag === receipt.event.etag) || Date.parse(result.lastSyncedAt || '') > receipt.at) receipts.current.delete(id);
        else { const index = items.findIndex(item => item.id === id); if (index >= 0) items[index] = receipt.event; else items.push(receipt.event); }
      }
      setDiscoverySnapshot({ key: discoveryKey, calendarId: result.calendarId, generation: result.generation });
      recovered(ticket, result); cachedVersion.current = version(result); rememberStatus(result);
      const manual = manualSync.current;
      if (manual?.scope === ticket && result.syncJob?.id === manual.id) {
        if (result.syncJob.state === 'done' && result.lastSyncedAt && result.lastSyncedAt !== manual.baseline && !result.error) {
          setRefreshReceipt(`${ticket}:${manual.id}`); manualSync.current = null;
        } else if (['failed', 'paused', 'cancelled', 'unknown'].includes(result.syncJob.state)) manualSync.current = null;
      }
      setEvents(items.filter(item => { const tombstone = deleted.current.get(item.id) || (item.recurringEventId ? deleted.current.get(item.recurringEventId) : undefined); return !tombstone || tombstone.calendarId !== result.calendarId || tombstone.generation !== result.generation; }));
    }
    return result;
  };
  const run = async <T,>(action: () => Promise<T>, channel: 'action' | 'sync' = 'action'): Promise<T | undefined> => {
    if (lock.current) return; lock.current = true; setBusy(true);
    const ticket = activeScope.current, owner = activeActionScope.current;
    if (channel === 'action') setActionNotice(null);
    try { return await action(); } catch (cause) {
      if (channel === 'sync') { setManualFeedback(previous => previous?.scope === ticket ? null : previous); failRead(cause, ticket, 'sync'); }
      else fail(cause, owner);
    }
    finally {
      lock.current = false; if (alive.current) setBusy(false);
      if (refreshQueued.current !== null && alive.current && visible.current.enabled && visible.current.focused) { const manual = refreshQueued.current; refreshQueued.current = null; void refreshLatest.current(manual); }
    }
  };
  const refresh = async (manual = true) => {
    if (!alive.current || !visible.current.enabled || !visible.current.focused || manual && currentGate().blocked) return;
    if (lock.current) { refreshQueued.current = Boolean(refreshQueued.current || manual); return; }
    const refreshScope = activeScope.current;
    if (manual) setManualFeedback({ scope: refreshScope });
    return run(async () => {
    const ticket = activeScope.current;
    let state;
    try { state = await load(); } catch (cause) { if (manual) setManualFeedback(null); failRead(cause, ticket); return; }
    if (!alive.current || ticket !== activeScope.current) return;
    if (currentGate().blocked) { if (manual) setManualFeedback(null); return; }
    if (state.status === 'connected' && state.calendarId) {
      const range = calendarRange(currentDate.current);
      const result = await manager.authorized(token => api.sync(token, range.startDate, range.endDate, manual ? 'manual' : 'automatic'));
      if (alive.current && ticket === activeScope.current) { rememberStatus(result); setReadNotice(null); setSyncExpired(''); setSyncCooldown(!result.accepted); }
      if (manual && alive.current && ticket === activeScope.current) {
        const job = result.syncJob;
        manualSync.current = job && !currentGate().blocked ? { scope: ticket, id: job.id, baseline: state.lastSyncedAt } : null;
        setManualFeedback(job && ['pending', 'running', 'waiting'].includes(job.state) && Date.parse(job.retryAt || '') <= Date.now() ? { scope: ticket, id: job.id } : null);
      }
      if (result.accepted || pending.current) void poll();
    } else if (manual) setManualFeedback(null);
    }, 'sync');
  };
  refreshLatest.current = refresh;
  const list = async (more = false) => {
    const ticket = activeScope.current;
    const result = await manager.authorized(token => api.calendars(token, more ? page || undefined : undefined));
    if (!alive.current || ticket !== activeScope.current) throw new Error('CALENDAR_SOURCE_CHANGED');
    setOptions(previous => more ? [...previous, ...result.items] : result.items); setPage(result.nextPageToken);
    return result;
  };
  const activate = async (state: CalendarStatus, ticket: string) => {
    const valid = () => alive.current && ticket === activeScope.current && visible.current.focused;
    if (!valid()) return;
    if (!state.calendarId) {
      setConnectionProgress({ scope: ticket, phase: 'selecting' });
      const choices = await list(); if (!valid()) return;
      const primary = choices.items.find(item => item.primary);
      if (!primary) throw new Error('CALENDAR_PRIMARY_UNAVAILABLE');
      state = await manager.authorized(token => api.select(token, primary.id));
      if (!valid()) return;
      rememberStatus(state); setEvents([]);
      const range = calendarRange(currentDate.current);
      // Connection is confirmed after selection; initial event sync is a separate outcome.
      void manager.authorized(token => api.sync(token, range.startDate, range.endDate, 'automatic')).then(() => { if (valid()) void poll(); }).catch(cause => failRead(cause, ticket, 'sync'));
    }
    return state;
  };
  const connect = async (accountEmail?: string) => run(async () => {
    const ticket = activeScope.current;
    const valid = () => alive.current && ticket === activeScope.current && visible.current.focused;
    setConnectionProgress({ scope: ticket, phase: 'starting' });
    try {
    const start = await manager.authorized(token => api.start(token));
    if (!valid()) return;
    setConnectionProgress({ scope: ticket, phase: 'choosing' });
    const grant = await authorizeCalendar(start.serverClientId, accountEmail);
    if (!valid()) return;
    setConnectionProgress({ scope: ticket, phase: 'exchanging' });
    const state = await manager.authorized(token => api.exchange(token, start.attemptId, grant.serverAuthCode));
    if (!valid()) return;
    rememberStatus(state); setEvents([]); setOptions([]); setColors([]);
    return await activate(state, ticket);
    } finally { if (alive.current && ticket === activeScope.current) setConnectionProgress(null); }
  });
  const acceptOperation = async (result: CalendarOperation, input: CalendarMutation, owner: string) => {
    if (!alive.current || owner !== activeActionScope.current || latestStatus.current?.generation !== input.generation || latestStatus.current?.calendarId !== input.calendarId) return;
    if (result.event && !result.event.allDay && result.event.startInstant && result.event.endInstant) {
      const start = zonedParts(result.event.startInstant, appTimezone()), end = zonedParts(result.event.endInstant, appTimezone());
      result = { ...result, event: { ...result.event, date: start.date, start: start.time, endDate: end.date, end: end.time } };
    }
    setOperation(result);
    if (result.state === 'done' && result.event && !result.event.series) {
      receipts.current.set(result.event.id, { event: result.event, owner: user!.id, calendarId: input.calendarId, generation: input.generation, at: Date.now() });
      if (receipts.current.size > 64) receipts.current.delete(receipts.current.keys().next().value!);
      setEvents(previous => [...previous.filter(item => item.id !== result.event!.id), result.event!]);
    }
    if (result.state === 'done' && result.deletedId) {
      receipts.current.delete(result.deletedId);
      deleted.current.set(result.deletedId, { calendarId: input.calendarId, generation: input.generation });
      if (deleted.current.size > 64) deleted.current.delete(deleted.current.keys().next().value!);
      setEvents(previous => previous.filter(item => item.id !== result.deletedId && (!('scope' in input) || input.scope !== 'series' || item.recurringEventId !== result.deletedId)));
    }
    if (['done', 'cancelled'].includes(result.state) || 'kind' in input && result.state === 'failed') {
      pending.current = null; await SecureStore.deleteItemAsync(key);
    }
  };
  const poll = async () => {
    if (polling.current) return; polling.current = true;
    const ticket = activeScope.current, owner = activeActionScope.current;
    let phase: 'read' | 'operation' = 'read';
    try {
      for (let i = 0; i < 40 && alive.current; i++) {
        await new Promise(resolve => setTimeout(resolve, 3000)); if (!alive.current || ticket !== activeScope.current || AppState.currentState !== 'active') break;
        let latest: CalendarStatus | undefined;
        try { latest = await load(); } catch (cause) { failRead(cause, ticket); }
        if (ticket !== activeScope.current) break;
        if (pending.current) {
          phase = 'operation';
          const input = pending.current;
          const result = await manager.authorized(token => api.operation(token, input.clientRequestId));
          await acceptOperation(result, input, owner);
          if (['done', 'failed', 'cancelled', 'paused'].includes(result.state)) {
            break;
          }
        }
        else if (latest?.syncJob && !['pending', 'waiting', 'running'].includes(latest.syncJob.state)) break;
        phase = 'read';
      }
    } catch (cause) { if (phase === 'operation') fail(cause, owner); else failRead(cause, ticket); } finally { polling.current = false; }
  };
  const sendMutation = (token: string, input: CalendarMutation) => 'kind' in input ? api.remove(token, input) : api.write(token, input);
  const submit = async (input: CalendarMutation) => run(async () => {
    const owner = activeActionScope.current;
    if (pending.current && pending.current.clientRequestId !== input.clientRequestId) { fail({ code: 'CALENDAR_OPERATION_PENDING' }); return; }
    await SecureStore.setItemAsync(key, JSON.stringify({ input, confirmedAt: Date.now() }));
    if (!alive.current || owner !== activeActionScope.current) return;
    pending.current = input;
    setOperation({ clientRequestId: input.clientRequestId, state: 'pending', event: null, error: null, retryAt: null });
    const result = await manager.authorized(token => sendMutation(token, input));
    await acceptOperation(result, input, owner);
    if (alive.current && owner === activeActionScope.current && !['done', 'cancelled', 'failed', 'paused'].includes(result.state)) void poll();
    return result;
  });
  const retryOperation = async () => run(async () => {
    if (!pending.current || !visible.current.enabled || !visible.current.focused) return;
    const input = pending.current, owner = activeActionScope.current;
    const current = () => alive.current && owner === activeActionScope.current && pending.current === input &&
      visible.current.enabled && visible.current.focused && latestStatus.current?.generation === input.generation && latestStatus.current?.calendarId === input.calendarId;
    try {
      let result = await manager.authorized(token => api.operation(token, input.clientRequestId));
      if (!current()) return;
      if ('kind' in input && result.state === 'unknown')
        result = await manager.authorized(token => api.retryDelete(token, input.clientRequestId));
      if (!current()) return;
      await acceptOperation(result, input, owner);
      if (result.state === 'done') { return result; }
      else void poll();
    } catch (cause) {
      if ((cause as { code?: string }).code === 'CALENDAR_OPERATION_NOT_FOUND') {
        if (!current()) return;
        const result = await manager.authorized(token => sendMutation(token, input)); await acceptOperation(result, input, owner); void poll();
      } else throw cause;
    }
  });
  const week = weekDates(selected)[0];
  useEffect(() => { receipts.current.clear(); setEvents([]); cachedVersion.current = ''; }, [enabled, week, user?.id, effectiveTimezone]);
  useEffect(() => { if (focused && enabled) void refresh(false); }, [focused, enabled, week, user?.id, effectiveTimezone]);
  // Cache-only foreground refresh: this never requests a Google API sync per tick.
  useEffect(() => {
    if (!focused || !enabled) return;
    let reading = false;
    const read = async () => {
      if (reading || lock.current || AppState.currentState !== 'active') return;
      const ticket = activeScope.current, sequence = ++readSequence.current;
      reading = true; try {
        const latest = await manager.authorized(token => api.status(token));
        if (!alive.current || ticket !== activeScope.current || sequence !== readSequence.current) return;
        if (version(latest) !== cachedVersion.current) await load(); else rememberStatus(latest);
        recovered(ticket, latest);
      } catch (cause) { if (sequence === readSequence.current) failRead(cause, ticket); } finally { reading = false; }
    };
    const timer = setInterval(() => { void read(); }, 3000);
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void refresh(false); });
    return () => { clearInterval(timer); subscription.remove(); };
  }, [focused, enabled, week, user?.id]);
  useEffect(() => { const owner = activeActionScope.current; void SecureStore.getItemAsync(key).then(value => {
    if (!alive.current || owner !== activeActionScope.current || !value) return;
    try {
      const record = JSON.parse(value);
      if (!record.input?.clientRequestId || !record.confirmedAt || Date.now() - record.confirmedAt > 24 * 3600000) {
        void SecureStore.deleteItemAsync(key); fail({ code: 'CALENDAR_OPERATION_EXPIRED' }); return;
      }
      pending.current = record.input; setOperation({ clientRequestId: pending.current!.clientRequestId, state: 'unknown', error: null, retryAt: null, event: null }); void retryOperation();
    }
    catch { fail({ code: 'CALENDAR_OPERATION_RECOVERY_FAILED' }); }
  }).catch(cause => fail(cause, owner)); }, [key]);
  const range = calendarRange(selected), sync = status?.syncJob;
  const matchingSync = sync && sync.window?.startDate === range.startDate && sync.window?.endDate === range.endDate;
  const syncKey = `${ticketScope}:${sync?.id}`;
  const syncing = Boolean(enabled && focused && matchingSync && ['pending', 'waiting', 'running'].includes(sync!.state) && syncExpired !== syncKey);
  useEffect(() => {
    if (!syncing) return;
    const timer = setTimeout(() => { setSyncExpired(syncKey); failRead({ code: 'CALENDAR_SYNC_WAITING' }, activeScope.current, 'sync'); }, 120000);
    return () => clearTimeout(timer);
  }, [syncKey, syncing]);
  const syncFailure = matchingSync && ['failed', 'paused', 'unknown'].includes(sync!.state) ? sync!.error || 'CALENDAR_UNAVAILABLE' : null;
  const refreshing = Boolean(manualFeedback?.scope === ticketScope && (!manualFeedback.id || matchingSync && sync?.id === manualFeedback.id && ['pending', 'waiting', 'running'].includes(sync.state) && Date.parse(sync.retryAt || '') <= Date.now()));
  useEffect(() => {
    if (!manualFeedback || manualFeedback.scope !== ticketScope) return;
    const timer = setTimeout(() => { setManualFeedback(null); failRead({ code: 'CALENDAR_SYNC_WAITING' }, manualFeedback.scope, 'sync'); }, 30000);
    return () => clearTimeout(timer);
  }, [manualFeedback?.scope, manualFeedback?.id, ticketScope]);
  useEffect(() => { if (manualFeedback?.id && !refreshing) setManualFeedback(null); }, [refreshing, manualFeedback?.id]);
  const discoveryReady = discoverySnapshot?.key === discoveryKey && discoverySnapshot.calendarId === status?.calendarId && discoverySnapshot.generation === status?.generation;
  return { ownerKey: user?.id || 'none', connectionPhase: connectionProgress?.scope === ticketScope ? connectionProgress.phase : null, refreshReceipt: refreshReceipt?.startsWith(`${ticketScope}:`) ? refreshReceipt : null, status, events, discoveryEvents: discoveryReady ? events : [], discoveryReady, options, page, busy, syncing, refreshing, syncCooldown, refreshBlocked: gate.blocked, refreshUnknown: gate.unknown,
    refreshRemaining: gate.remaining, colors, colorError, colorsLoading,
    loadColors: async () => {
      const ticket = activeActionScope.current, state = latestStatus.current;
      setColorsLoading(true); setColorError(false);
      try { const value = await manager.authorized(token => api.colors(token));
          if (alive.current && visible.current.enabled && visible.current.focused && ticket === activeActionScope.current && state?.generation === value.generation && state.calendarId === value.calendarId && latestStatus.current?.generation === state.generation && latestStatus.current?.calendarId === state.calendarId) { setColors(value.items); return value.items; }
      } catch { if (ticket === activeActionScope.current) setColorError(true); }
      finally { if (alive.current && ticket === activeActionScope.current) setColorsLoading(false); }
    },
    inspectEvent: (id: string) => run(async () => {
      const ticket = activeActionScope.current, state = latestStatus.current;
      const result = await manager.authorized(token => api.inspectEvent(token, id));
      if (alive.current && ticket === activeActionScope.current && latestStatus.current?.calendarId === state?.calendarId && latestStatus.current?.generation === state?.generation) return result;
    }),
    error: error || syncFailure, actionError, readError: readError || syncFailure, operation, connect, refresh,
    inspect: () => run(async () => { const ticket = activeScope.current; const state = await manager.authorized(token => api.status(token)); if (alive.current && ticket === activeScope.current) { rememberStatus(state); return state; } }),
    continueConnection: (expectedEmail?: string) => run(async () => { const ticket = activeScope.current; const state = await manager.authorized(token => api.status(token)); if (!alive.current || ticket !== activeScope.current) return; rememberStatus(state); if (expectedEmail && state.accountEmail !== expectedEmail) throw new Error('CALENDAR_CONNECTION_CHANGED'); if (!['connected', 'quota_paused'].includes(state.status)) throw new Error('CALENDAR_PERMISSION_REQUIRED'); return activate(state, ticket); }),
    showCalendars: () => run(() => list()), moreCalendars: () => run(() => list(true)), submit, retryOperation,
    select: (id: string) => run(async () => {
      const ticket = activeScope.current;
      const state = await manager.authorized(token => api.select(token, id)); if (!alive.current || ticket !== activeScope.current) return;
      rememberStatus(state); setEvents([]);
      const range = calendarRange(currentDate.current);
      await manager.authorized(token => api.sync(token, range.startDate, range.endDate, 'automatic')); if (!alive.current || ticket !== activeScope.current) return; void poll();
      return state;
    }),
    disconnect: () => run(async () => { const ticket = activeScope.current; await manager.authorized(token => api.disconnect(token)); if (!alive.current || ticket !== activeScope.current) return; pending.current = null; receipts.current.clear(); deleted.current.clear(); await SecureStore.deleteItemAsync(key); if (!alive.current || ticket !== activeScope.current) return; setOperation(null); setOptions([]); await load(); if (alive.current && ticket === activeScope.current) return true; }),
  };
}
