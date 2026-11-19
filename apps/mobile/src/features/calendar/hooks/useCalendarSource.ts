import { useEffect, useRef, useState } from 'react';
import { calendarOwnerStorage } from '../services/calendar-owner-storage';
import { useAuth } from '../../auth/context/AuthProvider';

/** Persist only the chosen adapter, scoped to the signed-in Lens owner. */
export function useCalendarSource() {
  const { user } = useAuth(), owner = user?.id || 'none';
  const SecureStore = calendarOwnerStorage(owner);
  const [source, setValue] = useState<'google' | 'device'>('google');
  const [readyOwner, setReadyOwner] = useState<string | null>(null);
  const [sourceError, setError] = useState<string | null>(null);
  const current = useRef(owner); current.current = owner;
  const version = useRef(0);
  useEffect(() => {
    let active = true; const ticket = ++version.current; setValue('google'); setReadyOwner(null); setError(null);
    void SecureStore.getItemAsync(`lens-calendar-source-${owner}`).then(value => {
      if (active && ticket === version.current && current.current === owner && (value === 'google' || value === 'device')) setValue(value);
    }).catch(() => { if (active && ticket === version.current) setError('CALENDAR_SOURCE_STORAGE_FAILED'); })
      .finally(() => { if (active && ticket === version.current && current.current === owner) setReadyOwner(owner); });
    return () => { active = false; };
  }, [owner]);
  const setSource = async (next: 'google' | 'device') => {
    const ticket = ++version.current;
    try {
      await SecureStore.setItemAsync(`lens-calendar-source-${owner}`, next);
      if (current.current !== owner || ticket !== version.current) return false;
      setValue(next); setReadyOwner(owner); setError(null); return true;
    } catch {
      if (current.current === owner && ticket === version.current) { setReadyOwner(owner); setError('CALENDAR_SOURCE_STORAGE_FAILED'); }
      return false;
    }
  };
  const sourceReady = readyOwner === owner;
  return { source: sourceReady ? source : 'google' as const, setSource, sourceError, sourceReady };
}
