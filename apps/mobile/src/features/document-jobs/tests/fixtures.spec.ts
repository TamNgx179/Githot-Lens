import { createDocumentJobsFixture } from '../fixtures/document-jobs.fixture';
import type { CloudJobAction } from '../index';
const id = (n: number) => `ec178889-53c2-4d51-b2e1-${String(n).padStart(12, '0')}`;
const manifest = (n = 1, purpose = 'extract-text') => ({ version: 1, clientRequestId: id(n), fingerprint: 'a'.repeat(64), purpose,
  consentVersion: 'documents-v1', confirmed: true, referenceTime: '2026-10-16T12:00:00Z', timezone: 'UTC',
  files: [{ fileId: id(999), mediaType: 'text/plain', byteLength: 10, sha256: 'b'.repeat(64) }] });
const upload = { fileId: id(999), localUri: 'content://synthetic/999', byteLength: 10, sha256: 'b'.repeat(64) };
async function queued(action: CloudJobAction, n = 1, purpose = 'extract-text') {
  const job = await action.create(manifest(n, purpose)); await action.uploadInput(job.jobId, upload); return action.submit(job.jobId);
}
it('has a deterministic explicit success lifecycle with versioned immutable output', async () => {
  const fixture = createDocumentJobsFixture({ currentSession: () => 'actor-a' }), { action } = fixture;
  const initial = await action.create(manifest()); expect(initial.mode).toBe('fixture'); expect(initial.accepted).toBe(false);
  await expect(action.submit(initial.jobId)).rejects.toThrow('JOB_NOT_READY');
  await expect(action.result(initial.jobId)).rejects.toThrow('JOB_NOT_READY');
  await action.uploadInput(initial.jobId, upload); const queue = await action.submit(initial.jobId);
  expect(queue.state).toBe('queued'); expect(queue.accepted).toBe(true); expect(await action.submit(initial.jobId)).toEqual(queue);
  expect(fixture.advance(initial.jobId, 'start').state).toBe('processing');
  expect(fixture.advance(initial.jobId, 'succeed').state).toBe('succeeded');
  const result = await action.result(initial.jobId);
  expect(result).toMatchObject({ version: 1, mode: 'fixture', resultVersion: 1, output: { kind: 'extracted-text', text: '' } });
  expect(Object.isFrozen(result.output)).toBe(true); expect(result.checksum).toHaveLength(64);
  expect((await action.lookup(manifest().clientRequestId))?.jobId).toBe(initial.jobId);
});
it('keeps fixtures isolated and idempotent while refusing a changed replay payload', async () => {
  const one = createDocumentJobsFixture({ currentSession: () => 'actor-a' }), two = createDocumentJobsFixture({ currentSession: () => 'actor-a' });
  const job = await one.action.create(manifest()); expect(await one.action.create(manifest())).toEqual(job);
  await expect(one.action.create({ ...manifest(), purpose: 'rag-index' })).rejects.toThrow('JOB_CONFLICT');
  expect(await two.action.lookup(manifest().clientRequestId)).toBeNull();
  await expect(two.action.status(job.jobId)).rejects.toThrow('JOB_NOT_FOUND');
});
it('enforces current actor scope for all operations without taking owner from input', async () => {
  let actor: string | null = 'actor-a'; const fixture = createDocumentJobsFixture({ currentSession: () => actor });
  const job = await queued(fixture.action); actor = 'actor-b';
  for (const method of ['status', 'result', 'cancel', 'remove', 'submit'] as const) await expect(fixture.action[method](job.jobId)).rejects.toThrow('JOB_NOT_FOUND');
  await expect(fixture.action.uploadInput(job.jobId, upload)).rejects.toThrow('JOB_NOT_FOUND');
  expect(await fixture.action.lookup(manifest().clientRequestId)).toBeNull();
  const other = await fixture.action.create(manifest()); expect(other.jobId).not.toBe(job.jobId);
  actor = null; await expect(fixture.action.status(job.jobId)).rejects.toThrow('JOB_PERMISSION_REQUIRED');
});
it('does not accept undeclared upload bytes or hashes and never opens the local URI', async () => {
  const fixture = createDocumentJobsFixture({ currentSession: () => 'actor-a' }), job = await fixture.action.create(manifest());
  for (const changed of [{ ...upload, sha256: 'c'.repeat(64) }, { ...upload, byteLength: 11 }, { ...upload, fileId: id(998) }]) {
    await expect(fixture.action.uploadInput(job.jobId, changed)).rejects.toThrow('JOB_CONFLICT');
  }
  await fixture.action.uploadInput(job.jobId, { ...upload, localUri: 'file:///does-not-exist.txt' });
  expect((await fixture.action.submit(job.jobId)).state).toBe('queued');
  await expect(fixture.action.uploadInput(job.jobId, upload)).rejects.toThrow('JOB_CONFLICT');
});
it('makes repeated processing cancellation idempotent until explicit acknowledgement', async () => {
  const fixture = createDocumentJobsFixture({ currentSession: () => 'actor-a' }), job = await queued(fixture.action);
  fixture.advance(job.jobId, 'start'); const cancel = await fixture.action.cancel(job.jobId);
  expect(cancel.state).toBe('cancel_requested'); expect(await fixture.action.cancel(job.jobId)).toEqual(cancel);
  expect(fixture.advance(job.jobId, 'ack-cancel').state).toBe('cancelled');
  await expect(fixture.action.result(job.jobId)).rejects.toThrow('JOB_NOT_READY');
  expect((await fixture.action.cancel(job.jobId)).state).toBe('cancelled');
});
it('cancels queued work without running it and deletes idempotently', async () => {
  const fixture = createDocumentJobsFixture({ currentSession: () => 'actor-a' }), job = await queued(fixture.action);
  expect((await fixture.action.cancel(job.jobId)).state).toBe('cancelled');
  expect(() => fixture.advance(job.jobId, 'start')).toThrow('JOB_CONFLICT');
  const deleted = await fixture.action.remove(job.jobId); expect(await fixture.action.remove(job.jobId)).toEqual(deleted);
  await expect(fixture.action.result(job.jobId)).rejects.toThrow('JOB_NOT_FOUND');
});
it('preserves successful terminal state after deadline then removes result at expiry', async () => {
  let now = Date.parse('2026-10-16T00:00:00Z');
  const fixture = createDocumentJobsFixture({ currentSession: () => 'actor-a', now: () => now }), job = await queued(fixture.action);
  fixture.advance(job.jobId, 'start'); fixture.advance(job.jobId, 'succeed'); now += 1_800_001;
  expect(() => fixture.advance(job.jobId, 'fail')).toThrow('JOB_CONFLICT');
  expect((await fixture.action.result(job.jobId)).resultVersion).toBe(1); now += 1_800_000;
  expect((await fixture.action.status(job.jobId)).state).toBe('expired');
  await expect(fixture.action.result(job.jobId)).rejects.toThrow('JOB_EXPIRED');
});
it('fails unfinished work at its fixture deadline without a fake result', async () => {
  let now = 0; const fixture = createDocumentJobsFixture({ currentSession: () => 'actor-a', now: () => now }), job = await queued(fixture.action);
  now = 1_800_000; expect(fixture.advance(job.jobId, 'start')).toMatchObject({ state: 'failed', error: 'JOB_EXPIRED' });
  await expect(fixture.action.result(job.jobId)).rejects.toThrow('JOB_NOT_READY');
});
it.each(['calendar-draft', 'rag-index'])('does not pretend to implement a %s result', async purpose => {
  const fixture = createDocumentJobsFixture({ currentSession: () => 'actor-a' }), job = await queued(fixture.action, 1, purpose);
  fixture.advance(job.jobId, 'start'); expect(fixture.advance(job.jobId, 'succeed')).toMatchObject({ state: 'failed', error: 'JOB_UNAVAILABLE' });
  await expect(fixture.action.result(job.jobId)).rejects.toThrow('JOB_NOT_READY');
});
it('bounds fixture memory instead of accumulating unbounded fake jobs', async () => {
  const fixture = createDocumentJobsFixture({ currentSession: () => 'actor-a' });
  for (let n = 1; n <= 64; n++) await fixture.action.create(manifest(n));
  await expect(fixture.action.create(manifest(65))).rejects.toThrow('JOB_FIXTURE_LIMIT');
});
