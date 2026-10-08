import { createContext, useContext, useEffect, useSyncExternalStore, type PropsWithChildren } from 'react';
import { SessionManager } from '../services/session-manager';
const AuthContext = createContext<SessionManager | null>(null);
export function AuthProvider({ manager, children }: PropsWithChildren<{ manager: SessionManager }>) {
  useEffect(() => { void manager.restore(); }, [manager]);
  return <AuthContext.Provider value={manager}>{children}</AuthContext.Provider>;
}
export function useAuth() {
  const manager = useContext(AuthContext);
  if (!manager) throw new Error('AUTH_PROVIDER_REQUIRED');
  const state = useSyncExternalStore(manager.subscribe, manager.getSnapshot, manager.getSnapshot);
  return { ...state, manager };
}
