import { describe, expect, it, vi } from 'vitest';
import { createResource } from './resource';
const deferred = <T>() => { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; }); return { promise, resolve, reject }; };
describe('operational resource lifecycle', () => {
  it('shares concurrent manual and periodic refresh instead of sending overlapping reads', async () => {
    const pending = deferred<number>(), load = vi.fn(() => pending.promise), resource = createResource(load, () => 'offline');
    resource.activate(); const first = resource.reload(), second = resource.reload();
    expect(first).toBe(second); await Promise.resolve(); expect(load).toHaveBeenCalledTimes(1);
    pending.resolve(7); await first; expect(resource.snapshot()).toEqual({ data: 7, loading: false, error: '' });
  });
  it('retains the last good data on failure and recovers on retry', async () => {
    const load = vi.fn<() => Promise<number>>().mockResolvedValueOnce(7).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(9);
    const resource = createResource(load, () => 'offline'); resource.activate(); await resource.reload(); await resource.reload();
    expect(resource.snapshot()).toEqual({ data: 7, loading: false, error: 'offline' }); await resource.reload();
    expect(resource.snapshot()).toEqual({ data: 9, loading: false, error: '' });
  });
  it('ignores a response from a disposed generation even after reactivation', async () => {
    const old = deferred<number>(), latest = deferred<number>();
    const resource = createResource(vi.fn<() => Promise<number>>().mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise), () => 'error');
    resource.activate(); const a = resource.reload(); await Promise.resolve(); resource.dispose(); resource.activate(); const b = resource.reload(); await Promise.resolve();
    latest.resolve(2); await b; old.resolve(1); await a; expect(resource.snapshot().data).toBe(2);
    resource.dispose(); await resource.reload(); expect(resource.snapshot().data).toBe(2);
  });
  it('waits for an existing read and then gets a fresh snapshot after a mutation', async () => {
    const pending = deferred<number>(), load = vi.fn<() => Promise<number>>().mockReturnValueOnce(pending.promise).mockResolvedValueOnce(8);
    const resource = createResource(load, () => 'offline'); resource.activate(); const old = resource.reload(); await Promise.resolve();
    const fresh = resource.reloadFresh(); pending.resolve(7); await old; await fresh;
    expect(load).toHaveBeenCalledTimes(2); expect(resource.snapshot().data).toBe(8);
  });
});
