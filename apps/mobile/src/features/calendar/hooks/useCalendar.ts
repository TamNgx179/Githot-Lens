import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import * as SecureStore from 'expo-secure-store';
import { useAuth } from '../../auth/context/AuthProvider';
import { calendarApi as api } from '../services/calendar-runtime';
import { authorizeCalendar, type CalendarItem, type CalendarMutation, type CalendarOperation, type CalendarOption, type CalendarStatus } from '../services/calendar-api';
import { calendarRange, weekDates } from '../model/calendar-model';

export function useCalendar(selected: string, enabled = true) {
  const { manager, user } = useAuth(), focused = useIsFocused();
  const [status, setStatus] = useState<CalendarStatus | null>(null), [events, setEvents] = useState<CalendarItem[]>([]);
  const [options, setOptions] = useState<CalendarOption[]>([]), [page, setPage] = useState<string | null>(null);
  type Notice = { scope: string; code: string; kind: 'read' | 'sync'; freshness: string | null };
  const [busy, setBusy] = useState(false), [actionNotice, setActionNotice] = useState<{ scope: string; code: string } | null>(null);
  const [readNotice, setReadNotice] = useState<Notice | null>(null), [operation, setOperation] = useState<CalendarOperation | null>(null);
  const alive = useRef(true), lock = useRef(false), polling = useRef(false), pending = useRef<CalendarMutation | null>(null);
  const receipts = useRef(new Map<string, { event: CalendarItem; owner: string; calendarId: string; generation: number; at: number }>());
  const deleted = useRef(new Map<string, { calendarId: string; generation: number }>());
  const [syncExpired, setSyncExpired] = useState('');
  const [syncCooldown, setSyncCooldown] = useState(false);
  const [manualFeedback, setManualFeedback] = useState<{ scope: string; id?: string } | null>(null);
  const currentDate = useRef(selected); currentDate.current = selected;
  const scope = `${user?.id}:${selected}:${enabled}:${focused}`;
  const epoch = useRef({ scope, value: 0 });
  if (epoch.current.scope !== scope) epoch.current = { scope, value: epoch.current.value + 1 };
  const ticketScope = `${scope}:${epoch.current.value}`;
  const activeScope = useRef(ticketScope); activeScope.current = ticketScope;
  const actionKey = `${user?.id}:${enabled}`, actionEpoch = useRef({ key: actionKey, value: 0 });
  if (actionEpoch.current.key !== actionKey) actionEpoch.current = { key: actionKey, value: actionEpoch.current.value + 1 };
  const actionScope = `${actionKey}:${actionEpoch.current.value}`, activeActionScope = useRef(actionScope); activeActionScope.current = actionScope;
  const latestStatus = useRef(status); latestStatus.current = status;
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
    setStatus(null); setEvents([]); setOperation(null); setOptions([]); setPage(null);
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
      recovered(ticket, result); latestStatus.current = result; cachedVersion.current = version(result); setStatus(result);
      setEvents(items.filter(item => { const tombstone = deleted.current.get(item.id); return !tombstone || tombstone.calendarId !== result.calendarId || tombstone.generation !== result.generation; }));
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
    if (lock.current) { refreshQueued.current = Boolean(refreshQueued.current || manual); return; }
    const refreshScope = activeScope.current;
    if (manual) setManualFeedback({ scope: refreshScope });
    return run(async () => {
    const ticket = activeScope.current;
    let state;
    try { state = await load(); } catch (cause) { if (manual) setManualFeedback(null); failRead(cause, ticket); return; }
    if (!alive.current || ticket !== activeScope.current) return;
    if (state.status === 'connected' && state.calendarId) {
      const range = calendarRange(currentDate.current);
      const result = await manager.authorized(token => api.sync(token, range.startDate, range.endDate));
      if (alive.current && ticket === activeScope.current) { setStatus(result); setReadNotice(null); setSyncExpired(''); setSyncCooldown(!result.accepted); }
      if (manual && alive.current && ticket === activeScope.current) {
        const job = result.syncJob;
        setManualFeedback(job && ['pending', 'running', 'waiting'].includes(job.state) && Date.parse(job.retryAt || '') <= Date.now() ? { scope: ticket, id: job.id } : null);
      }
      if (result.accepted || pending.current) void poll();
    } else if (manual) setManualFeedback(null);
    }, 'sync');
  };
  refreshLatest.current = refresh;
  const list = async (more = false) => {
    const result = await manager.authorized(token => api.calendars(token, more ? page || undefined : undefined));
    if (alive.current) { setOptions(previous => more ? [...previous, ...result.items] : result.items); setPage(result.nextPageToken); }
  };
  const connect = async () => run(async () => {
    const start = await manager.authorized(token => api.start(token));
    const grant = await authorizeCalendar(start.serverClientId);
    const state = await manager.authorized(token => api.exchange(token, start.attemptId, grant.serverAuthCode));
    if (alive.current) setStatus(state); await list();
  });
  const acceptOperation = async (result: CalendarOperation, input: CalendarMutation, owner: string) => {
    if (!alive.current || owner !== activeActionScope.current || latestStatus.current?.generation !== input.generation || latestStatus.current?.calendarId !== input.calendarId) return;
    setOperation(result);
    if (result.state === 'done' && result.event) {
      receipts.current.set(result.event.id, { event: result.event, owner: user!.id, calendarId: input.calendarId, generation: input.generation, at: Date.now() });
      if (receipts.current.size > 64) receipts.current.delete(receipts.current.keys().next().value!);
      setEvents(previous => [...previous.filter(item => item.id !== result.event!.id), result.event!]);
    }
    if (result.state === 'done' && result.deletedId) {
      receipts.current.delete(result.deletedId);
      deleted.current.set(result.deletedId, { calendarId: input.calendarId, generation: input.generation });
      if (deleted.current.size > 64) deleted.current.delete(deleted.current.keys().next().value!);
      setEvents(previous => previous.filter(item => item.id !== result.deletedId));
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
    if (!pending.current) return;
    const input = pending.current, owner = activeActionScope.current;
    try {
      let result = await manager.authorized(token => api.operation(token, input.clientRequestId));
      if ('kind' in input && result.state === 'unknown' && owner === activeActionScope.current)
        result = await manager.authorized(token => api.retryDelete(token, input.clientRequestId));
      await acceptOperation(result, input, owner);
      if (result.state === 'done') { return result; }
      else void poll();
    } catch (cause) {
      if ((cause as { code?: string }).code === 'CALENDAR_OPERATION_NOT_FOUND') {
        if (owner !== activeActionScope.current) return;
        const result = await manager.authorized(token => sendMutation(token, input)); await acceptOperation(result, input, owner); void poll();
      } else throw cause;
    }
  });
  const week = weekDates(selected)[0];
  useEffect(() => { if (focused && enabled) void refresh(false); }, [focused, enabled, week, user?.id]);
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
        if (version(latest) !== cachedVersion.current) await load(); else setStatus(latest);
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
  return { status, events, options, page, busy, syncing, refreshing, syncCooldown, error: error || syncFailure, actionError, readError: readError || syncFailure, operation, connect, refresh, inspect: () => run(async () => { await load(); }),
    showCalendars: () => run(() => list()), moreCalendars: () => run(() => list(true)), submit, retryOperation,
    select: (id: string) => run(async () => {
      const state = await manager.authorized(token => api.select(token, id)); if (alive.current) { setStatus(state); setEvents([]); }
      const range = calendarRange(currentDate.current);
      await manager.authorized(token => api.sync(token, range.startDate, range.endDate)); void poll();
      return state;
    }),
    disconnect: () => run(async () => { await manager.authorized(token => api.disconnect(token)); pending.current = null; receipts.current.clear(); deleted.current.clear(); await SecureStore.deleteItemAsync(key); if (alive.current) { setOperation(null); setOptions([]); } await load(); return true; }),
  };
}
