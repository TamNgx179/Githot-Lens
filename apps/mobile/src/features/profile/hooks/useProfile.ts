import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../../auth/context/AuthProvider';
import { authApi } from '../../../app/auth-runtime';
import type { UserProfile } from '../../auth/types/auth.types';

export function useProfile() {
  const { manager, user } = useAuth();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(false);
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const version = ++sequence.current;
    setLoading(true); setError(false);
    try {
      const next = await manager.authorized(token => authApi!.me(token));
      if (version === sequence.current) setProfile(next);
    } catch {
      if (version === sequence.current) setError(true);
    } finally {
      if (version === sequence.current) setLoading(false);
    }
  }, [manager, user?.id]);
  useFocusEffect(useCallback(() => {
    void load();
    return () => { sequence.current++; };
  }, [load]));
  return { profile, setProfile, loading, error, load };
}
