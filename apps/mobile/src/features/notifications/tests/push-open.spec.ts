import { findPushedJob, parsePushOpen, PushOpenRouter } from '../services/push-open';

describe('job-ready push open', () => {
  it('accepts only metadata job-ready payloads with a safe job id', () => {
    expect(parsePushOpen({ kind: 'job-ready', jobId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' })).toEqual({ kind: 'job-ready', jobId: '7c9e6679-7425-40de-944b-e07fc1f90ae7' });
    for (const bad of [null, undefined, 'job-ready', {}, { kind: 'job-ready' }, { kind: 'calendar', jobId: 'a' }, { kind: 'job-ready', jobId: '../result' },
      { kind: 'job-ready', jobId: 'x'.repeat(81) }, { kind: 'job-ready', jobId: 42 }, { kind: 'job-ready', jobId: 'a b' }])
      expect(parsePushOpen(bad)).toBeNull();
  });

  it('accepts a Zalo draft notification only with a server draft id', () => {
    const draftId = 'a'.repeat(32);
    expect(parsePushOpen({ kind: 'zalo-draft', draftId, count: '1' })).toEqual({ kind: 'zalo-draft', draftId, single: true });
    for (const count of ['3', undefined, 1]) expect(parsePushOpen({ kind: 'zalo-draft', draftId, count })).toEqual({ kind: 'zalo-draft', draftId, single: false });
    for (const bad of [undefined, '../x', 'A'.repeat(32), 'a'.repeat(31), 7]) expect(parsePushOpen({ kind: 'zalo-draft', draftId: bad, count: '1' })).toBeNull();
    const ports = { open: jest.fn(), ready: jest.fn(), generic: jest.fn() }, router = new PushOpenRouter(ports), data = { kind: 'zalo-draft', draftId, count: '1' };
    router.received(data); router.received(data); expect(ports.ready).toHaveBeenCalledTimes(1);
    router.response('tap', data); router.response('tap', data); expect(ports.open).toHaveBeenCalledTimes(1); expect(ports.generic).not.toHaveBeenCalled();
  });

  it('routes a tap once even when cold start and the listener both report it', () => {
    const ports = { open: jest.fn(), ready: jest.fn(), generic: jest.fn() };
    const router = new PushOpenRouter(ports);
    const data = { kind: 'job-ready', jobId: 'job-1' };
    router.response('notification-1', data);
    router.response('notification-1', data);
    expect(ports.open).toHaveBeenCalledTimes(1);
    expect(ports.open).toHaveBeenCalledWith({ kind: 'job-ready', jobId: 'job-1' });
    router.response('notification-2', { unexpected: true });
    expect(ports.generic).toHaveBeenCalledTimes(1);
    router.response('', data);
    expect(ports.open).toHaveBeenCalledTimes(1);
  });

  it('foreground delivery informs without navigating; nothing happens after the session changed', () => {
    let current = true;
    const ports = { open: jest.fn(), ready: jest.fn(), generic: jest.fn() };
    const router = new PushOpenRouter(ports, () => current);
    router.received({ kind: 'job-ready', jobId: 'job-2' });
    expect(ports.ready).toHaveBeenCalledWith({ kind: 'job-ready', jobId: 'job-2' });
    router.received({ kind: 'job-ready', jobId: 'job-2' });
    expect(ports.ready).toHaveBeenCalledTimes(1);
    expect(ports.open).not.toHaveBeenCalled();
    current = false;
    router.response('notification-3', { kind: 'job-ready', jobId: 'job-3' });
    router.received({ kind: 'job-ready', jobId: 'job-3' });
    expect(ports.open).not.toHaveBeenCalled();
    expect(ports.ready).toHaveBeenCalledTimes(1);
  });

  it('focuses only a job this session holds and has not asked to delete', () => {
    const refs = [
      { requestId: 'r1', deleteRequested: false, snapshot: { jobId: 'job-a' } },
      { requestId: 'r2', deleteRequested: true, snapshot: { jobId: 'job-b' } },
      { requestId: 'r3', deleteRequested: false, snapshot: null },
    ];
    expect(findPushedJob(refs, 'job-a')?.requestId).toBe('r1');
    expect(findPushedJob(refs, 'job-b')).toBeNull();
    expect(findPushedJob(refs, 'job-other-owner')).toBeNull();
  });
});
