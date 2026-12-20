/** Small async resource with single-flight refresh and explicit lifecycle ownership. */
export function createResource<T>(load: () => Promise<T>, message: (error: unknown) => string) {
  let state: { data: T | null; loading: boolean; error: string } = { data: null, loading: true, error: '' };
  let active = false, version = 0, flight: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const publish = (next: typeof state) => { state = next; listeners.forEach(listener => listener()); };
  const reload = (): Promise<void> => {
    if (!active) return Promise.resolve();
    if (flight) return flight;
    const generation = version;
    publish({ ...state, loading: true, error: '' });
    const request = Promise.resolve().then(load).then(data => {
      if (active && generation === version) publish({ data, loading: false, error: '' });
    }).catch(error => {
      if (active && generation === version) publish({ ...state, loading: false, error: message(error) });
    }).finally(() => { if (generation === version) flight = null; });
    flight = request;
    return request;
  };
  return {
    snapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    activate: () => { active = true; version++; flight = null; },
    dispose: () => { active = false; version++; flight = null; },
    reload,
    reloadFresh: async () => { if (flight) await flight; await reload(); },
  };
}
