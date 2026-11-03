import { createContext, useCallback, useContext, useMemo, useState, type PropsWithChildren } from 'react';

/** A tapped job-ready notification waiting for the Documents cloud panel to focus it. */
export type PushTarget = { jobId: string; seq: number };
type Value = { target: PushTarget | null; focus(jobId: string): void; done(seq: number): void };

const noop: Value = { target: null, focus: () => undefined, done: () => undefined };
const Context = createContext<Value>(noop);

export function PushTargetProvider({ children }: PropsWithChildren) {
  const [target, setTarget] = useState<PushTarget | null>(null);
  const focus = useCallback((jobId: string) => setTarget(previous => ({ jobId, seq: (previous?.seq ?? 0) + 1 })), []);
  const done = useCallback((seq: number) => setTarget(previous => previous?.seq === seq ? null : previous), []);
  const value = useMemo(() => ({ target, focus, done }), [target, focus, done]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Outside the provider (tests, isolated screens) this is inert. */
export function usePushTarget() { return useContext(Context); }
