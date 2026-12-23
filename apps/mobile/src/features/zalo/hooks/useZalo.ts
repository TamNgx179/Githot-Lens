import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useAuth } from '../../auth/context/AuthProvider';
import { AuthFailure } from '../../auth/services/session-manager';
import { zaloApi, zaloLedger } from '../services/zalo-runtime';
import type { ZaloCode, ZaloDraft, ZaloStatus } from '../services/zalo-api';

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
  const [status, setStatus] = useState<ZaloStatus | null>(null), [code, setCode] = useState<ZaloCode | null>(null);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<false | 'error' | 'limit'>(false), lock = useRef(false), turn = useRef(0);
  const load = useCallback(async () => {
    if (!owner) return;
    const ticket = ++turn.current;
    try {
      const next = await manager.authorized(token => zaloApi.status(token));
      if (alive.current && ticket === turn.current) { setStatus(next); if (next.link) setCode(null); }
    } catch { /* Keep the last known state. An unknown server never reveals the entry. */ }
  }, [manager, owner]);
  const alive = useActive(load);
  const run = async (action: () => Promise<void>) => {
    if (lock.current) return false;
    lock.current = true; ++turn.current; setBusy(true); setFailed(false);
    try { await action(); return true; }
    catch (error) {
      if (alive.current) { if (error instanceof AuthFailure && error.code === 'ZALO_ALREADY_LINKED') { lock.current = false; await load(); } else setFailed(error instanceof AuthFailure && error.code === 'ZALO_RATE_LIMITED' ? 'limit' : 'error'); }
      return false;
    } finally { lock.current = false; if (alive.current) setBusy(false); }
  };
  const waiting = Boolean(code);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active' && !lock.current) void load(); }, 4000);
    return () => clearInterval(timer);
  }, [waiting, load]);
  return { status, code, busy, failed, load, clearCode: () => { setCode(null); setFailed(false); },
    requestCode: () => run(async () => { const next = await manager.authorized(token => zaloApi.createCode(token)); if (alive.current) setCode(next); }),
    disconnect: () => run(async () => {
      await manager.authorized(token => zaloApi.unlink(token));
      await zaloLedger(owner!).forget();
      if (alive.current) { setCode(null); setStatus(previous => previous && { ...previous, link: null, pendingDrafts: 0 }); }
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
    const ticket = ++turn.current;
    let linked = false;
    try {
      const status = await manager.authorized(token => zaloApi.status(token)); linked = Boolean(status.link);
      const next = linked ? (await Promise.all([manager.authorized(token => zaloApi.drafts(token)), ledger.load()]))[0] : [];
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
