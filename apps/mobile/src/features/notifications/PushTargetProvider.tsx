import { createContext, useCallback, useContext, useMemo, useState, type PropsWithChildren } from 'react';

/** A tapped job-ready notification waiting for the Documents cloud panel to focus it. */
export type PushTarget = { jobId: string; seq: number };
/** A tapped Zalo draft notification waiting for Calendar. `single` opens the draft itself, otherwise the list. */
export type DraftTarget = { draftId: string; single: boolean; seq: number };
type Value = { target: PushTarget | null; focus(jobId: string): void; done(seq: number): void;
  draft: DraftTarget | null; focusDraft(draftId: string, single: boolean): void; draftDone(seq: number): void;
  /** Changes when a draft notification arrives while the app is open, so a visible list can refresh. */
  arrivals: number; draftArrived(): void };

const noop: Value = { target: null, focus: () => undefined, done: () => undefined,
  draft: null, focusDraft: () => undefined, draftDone: () => undefined, arrivals: 0, draftArrived: () => undefined };
const Context = createContext<Value>(noop);

export function PushTargetProvider({ children }: PropsWithChildren) {
  const [target, setTarget] = useState<PushTarget | null>(null);
  const focus = useCallback((jobId: string) => setTarget(previous => ({ jobId, seq: (previous?.seq ?? 0) + 1 })), []);
  const done = useCallback((seq: number) => setTarget(previous => previous?.seq === seq ? null : previous), []);
  const [draft, setDraft] = useState<DraftTarget | null>(null), [arrivals, setArrivals] = useState(0);
  const focusDraft = useCallback((draftId: string, single: boolean) => setDraft(previous => ({ draftId, single, seq: (previous?.seq ?? 0) + 1 })), []);
  const draftDone = useCallback((seq: number) => setDraft(previous => previous?.seq === seq ? null : previous), []);
  const draftArrived = useCallback(() => setArrivals(previous => previous + 1), []);
  const value = useMemo(() => ({ target, focus, done, draft, focusDraft, draftDone, arrivals, draftArrived }),
    [target, focus, done, draft, focusDraft, draftDone, arrivals, draftArrived]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** Outside the provider (tests, isolated screens) this is inert. */
export function usePushTarget() { return useContext(Context); }
