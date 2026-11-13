import { cloudJobPresentation, newestCloudJobs, pendingCloudJob } from '../cloud-job-presentation';
import type { CloudReference } from '../../features/document-jobs/cloud-job-runtime';
const t = (en: string, _vi: string) => en;
const ref = (state: string | null, progress: unknown = null): CloudReference => ({ requestId: 'local', manifest: { purpose: 'calendar-draft', referenceTime: '2026-11-08T00:00:00Z' } as CloudReference['manifest'], deleteRequested: false,
  snapshot: state ? { state, progress } as CloudReference['snapshot'] : null });
it.each(['uploading','waiting_handler','dispatch_pending','queued','processing','succeeded','failed','cancel_requested','cancelled','deletion_pending','deleted','expired',null])('presents %s without server state codes or invented completion', state => {
  const value = cloudJobPresentation(ref(state), t);
  expect(value.status.length).toBeGreaterThan(0);
  expect(value.status).not.toMatch(/waiting_handler|dispatch_pending|cancel_requested|deletion_pending/);
  expect(value.canReview).toBe(state === 'succeeded');
  expect(value.progress).toBeNull();
});
it.each([NaN, Infinity, -1, 1, 1.1, '0.5', null])('does not show false completion/progress %s', value => {
  expect(cloudJobPresentation(ref('processing', value), t).progress).toBeNull();
});
it('shows finite server progress and prioritizes durable deletion over unknown receipts and cached success', () => {
  expect(cloudJobPresentation(ref('processing', .45), t).progress).toBe(.45);
  for (const state of [null, 'succeeded']) {
    const value = cloudJobPresentation({ ...ref(state), deleteRequested: true }, t);
    expect(value.status).toBe('Deletion pending'); expect(value.canReview).toBe(false);
    expect(value.detail).toContain('server confirmation');
  }
});
it('uses friendly allowlisted failure and legacy fallback in both languages', () => {
  const value = ref('failed'); value.snapshot = { ...value.snapshot!, diagnostic: { version: 1, phase: 'handler', code: 'AI_NOT_CONFIGURED' } };
  expect(cloudJobPresentation(value, t).detail).toContain('not ready');
  expect(cloudJobPresentation(value, (_en, vi) => vi).detail).toContain('chưa sẵn sàng');
  expect(cloudJobPresentation(ref(null), t).detail).toContain('nothing is sent again');
  expect(pendingCloudJob(ref('succeeded'))).toBe(false);
  expect(pendingCloudJob(ref(null))).toBe(true);
});
it('sorts newest first without mutating durable references', () => {
  const first = ref('queued'), second = { ...ref('queued'), requestId: 'next', manifest: { ...first.manifest, referenceTime: '2026-11-09T00:00:00Z' } };
  const values = [first, second]; expect(newestCloudJobs(values)).toEqual([second, first]); expect(values[0]).toBe(first);
});
