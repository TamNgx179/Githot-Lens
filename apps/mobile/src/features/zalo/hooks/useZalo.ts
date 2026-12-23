import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useAuth } from '../../auth/context/AuthProvider';
import { autoSaveConfirmed, onConfirmedSaved, zaloApi, zaloLedger } from '../services/zalo-runtime';
import { zaloLinkInbox } from '../services/zalo-link-inbox';
import type { ZaloDraft, ZaloStatus } from '../services/zalo-api';

/** Mount under a key that changes with the signed-in account; no state is shared between accounts. */
function useActive(load: () => Promise<unknown>) {
  const focused = useIsFocused(), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    if (!focused) return;
    void load();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => subscription.remove();
  }, [focused, load]);
  return alive;
}
export function useZaloConnection() {
  const { manager, user } = useAuth(), owner = user?.id;
  const [status, setStatus] = useState<ZaloStatus | null>(null);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false), lock = useRef(false), turn = useRef(0);
  const load = useCallback(async () => {
    if (!owner) return;
    const ticket = ++turn.current;
    try {
      const next = await manager.authorized(token => zaloApi.status(token));
      if (alive.current && ticket === turn.current) setStatus(next);
    } catch { /* Keep the last known state. An unknown server never reveals the entry. */ }
  }, [manager, owner]);
  const alive = useActive(load);
  useEffect(() => zaloLinkInbox.onLinked(() => void load()), [load]);
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return false;
    lock.current = true; ++turn.current; setBusy(true); setFailed(false);
    try { await action(); return true; }
    catch { if (alive.current) setFailed(true); return false; } finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  return { status, busy, failed, load, clearFailure: () => setFailed(false),
    disconnect: () => run(async () => {
      await manager.authorized(token => zaloApi.unlink(token));
      await zaloLedger(owner!).forget();
      if (alive.current) { setStatus(previous => previous && { ...previous, link: null, pendingDrafts: 0 }); }
    }) };
}
export function useZaloDrafts() {
  const { manager, user } = useAuth(), owner = user?.id || 'none', ledger = zaloLedger(owner);
  const [items, setItems] = useState<ZaloDraft[]>([]), [failed, setFailed] = useState(false), [, redraw] = useState(0);
  const turn = useRef(0), removing = useRef(new Set<string>());
  /** The load number of the newest successful load; a caller that must see fresh data waits for `fresh()`. */
  const [loaded, setLoaded] = useState(0), wanted = useRef(0);
  const remove = useCallback(async (id: string) => {
    if (removing.current.has(id)) return false;
    removing.current.add(id);
    try {
      await manager.authorized(token => zaloApi.removeDraft(token, id));
      ++turn.current; if (alive.current) setItems(previous => previous.filter(item => item.id !== id));
      await ledger.forget([id]);
      if (alive.current && wanted.current) void reload.current(); // The removal overtook a load someone waits for.
      return true;
    } catch { return false; } finally { removing.current.delete(id); }
  }, [manager, ledger]);
  const load = useCallback(async () => {
    if (owner === 'none') return;
    const ticket = ++turn.current, epoch = manager.sessionEpoch;
    let linked = false;
    try {
      // A group member can share a draft by e-mail, so drafts exist without a linked Zalo account too.
      const status = await manager.authorized(token => zaloApi.status(token)); linked = Boolean(status.link);
      const next = status.available ? (await Promise.all([manager.authorized(token => zaloApi.drafts(token)), ledger.load()]))[0] : [];
      if (next.some(item => item.approved)) await autoSaveConfirmed(owner, next, () => alive.current && manager.sessionEpoch === epoch);
      if (!alive.current || ticket !== turn.current) return;
      setItems(next); setFailed(false); setLoaded(ticket);
      // A saved draft stays hidden and its removal is retried until the server accepts it.
      for (const item of next) if (ledger.state(item.id) === 'saved') void remove(item.id);
    } catch { if (alive.current && ticket === turn.current && (linked || current.current.length || wanted.current)) setFailed(true); }
  }, [manager, owner, ledger, remove]);
  const alive = useActive(load), current = useRef(items); current.current = items;
  const reload = useRef(load); reload.current = load;
  const request = useCallback(() => { wanted.current = turn.current + 1; void load(); }, [load]);
  const settle = useCallback(() => { wanted.current = 0; }, []);
  useEffect(() => ledger.subscribe(() => {
    if (!alive.current) return;
    redraw(value => value + 1);
    for (const item of current.current) if (ledger.state(item.id) === 'saved') void remove(item.id);
  }), [ledger, remove]);
  return { items: items.filter(item => ledger.state(item.id) !== 'saved'), failed, load, remove, ledger, request, settle, fresh: wanted.current > 0 && loaded >= wanted.current };
}
/** Finishes schedules confirmed in Zalo whenever the app is opened, on any screen. */
export function useConfirmedZaloDrafts(owner: string, arrivals: number, onSaved: (items: ZaloDraft[]) => void) {
  const { manager } = useAuth(), notify = useRef(onSaved); notify.current = onSaved;
  useEffect(() => {
    let alive = true; const epoch = manager.sessionEpoch, ledger = zaloLedger(owner), current = () => alive && manager.sessionEpoch === epoch;
    const run = async () => {
      try {
        const [items] = await Promise.all([manager.authorized(token => zaloApi.drafts(token)), ledger.load()]);
        if (!current() || !items.some(item => item.approved)) return;
        await autoSaveConfirmed(owner, items, current);
        for (const item of items) if (current() && item.approved && ledger.state(item.id) === 'saved') { await manager.authorized(token => zaloApi.removeDraft(token, item.id)); await ledger.forget([item.id]); }
      } catch { /* Offline or an older server: the draft waits and the next opening tries again. */ }
    };
    const stop = onConfirmedSaved(items => notify.current(items)), subscription = AppState.addEventListener('change', state => { if (state === 'active') void run(); });
    void run();
    return () => { alive = false; stop(); subscription.remove(); };
  }, [manager, owner, arrivals]);
}
