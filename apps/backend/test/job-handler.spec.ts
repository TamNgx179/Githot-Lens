import 'reflect-metadata';
import { describe, expect, it } from '@jest/globals';
import { Test } from '@nestjs/testing';
import { DocumentJobsModule } from '../src/features/document-jobs/document-jobs.module.js';
import { DocumentJobHandlerRegistry, jobCompletedFromReceipt, type JobExecutionContext } from '../src/features/document-jobs/index.js';
import * as publicApi from '../src/features/document-jobs/index.js';
import { createJobHandlerFixture } from '../src/features/document-jobs/fixtures/job-handler.fixture.js';

function context(overrides: Partial<JobExecutionContext> = {}): JobExecutionContext {
  return { version: 1, ownerId: 'synthetic-owner', jobId: 'synthetic-job', generation: 1, lease: 'synthetic-lease',
    deadline: Date.now() + 60000, inputFingerprint: 'a'.repeat(64), signal: new AbortController().signal,
    assertCurrent: async () => {}, checkpoint: async () => {}, ...overrides };
}
describe('document handler composition contracts (no persistence or consumer)', () => {
  it('exports a production registry with no installed fake or default handler', async () => {
    const module = await Test.createTestingModule({ imports: [DocumentJobsModule] }).compile();
    const registry = module.get(DocumentJobHandlerRegistry);
    expect(registry.kinds()).toEqual([]); expect(publicApi).not.toHaveProperty('createJobHandlerFixture');
    await expect(registry.execute('document.process', {}, context())).rejects.toMatchObject({ code: 'JOB_HANDLER_UNAVAILABLE' });
    await module.close();
  });
  it('registers explicit document and RAG fixtures and uses guarded checkpoints', async () => {
    const registry = new DocumentJobHandlerRegistry(); registry.register(createJobHandlerFixture()); registry.register(createJobHandlerFixture('rag.index'));
    const checkpoints: unknown[] = [];
    const ctx = context({ checkpoint: async value => { checkpoints.push(value); } });
    expect(await registry.execute('document.process', { units: 5 }, ctx)).toEqual({ fixture: true, units: 5 });
    expect(checkpoints).toEqual([{ version: 1, completedUnits: 5 }]); expect(Object.isFrozen(registry.kinds())).toBe(true);
    expect(await registry.execute('rag.index', { units: 0 }, ctx)).toEqual({ fixture: true, units: 0 });
  });
  it('rejects duplicate, unsupported or incomplete registrations', () => {
    const registry = new DocumentJobHandlerRegistry(), fixture = createJobHandlerFixture(); registry.register(fixture);
    expect(() => registry.register(fixture)).toThrow('JOB_HANDLER_DUPLICATE');
    for (const value of [null, { ...fixture, kind: 'unknown' }, { ...fixture, version: 2 }, { ...fixture, parseResult: null }, { ...fixture, cleanup: null }]) {
      expect(() => new DocumentJobHandlerRegistry().register(value as any)).toThrow('JOB_HANDLER_INVALID');
    }
  });
  it('captures handler methods rather than allowing replacement after registration', async () => {
    const registry = new DocumentJobHandlerRegistry(), fixture = createJobHandlerFixture(); registry.register(fixture);
    fixture.run = async () => ({ fixture: true, units: 99 });
    expect(await registry.execute('document.process', { units: 2 }, context())).toEqual({ fixture: true, units: 2 });
  });
  it.each([null, {}, { units: -1 }, { units: 101 }, { units: 1.5 }, { units: 1, owner: 'forged' }])('validates fixture input %# before handling it', async input => {
    const registry = new DocumentJobHandlerRegistry(); registry.register(createJobHandlerFixture());
    await expect(registry.execute('document.process', input, context())).rejects.toMatchObject({ code: 'JOB_HANDLER_INVALID' });
  });
  it('validates handler output rather than reporting malformed results as success', async () => {
    const registry = new DocumentJobHandlerRegistry(), fixture = createJobHandlerFixture();
    fixture.run = async () => ({ fixture: true, units: 101 }); registry.register(fixture);
    await expect(registry.execute('document.process', { units: 1 }, context())).rejects.toThrow('JOB_HANDLER_INVALID');
  });
  it.each([{ version: 2 }, { ownerId: '' }, { jobId: '' }, { generation: 0 }, { lease: '' },
    { inputFingerprint: { toString: () => 'a'.repeat(64) } }, { deadline: Infinity }, { checkpoint: undefined }])('refuses invalid execution context %#', async patch => {
    const registry = new DocumentJobHandlerRegistry(); registry.register(createJobHandlerFixture());
    await expect(registry.execute('document.process', { units: 1 }, context(patch as any))).rejects.toMatchObject({ code: 'JOB_CONTEXT_INVALID' });
  });
  it('refuses cancellation and deadlines before invoking a handler', async () => {
    const registry = new DocumentJobHandlerRegistry(); registry.register(createJobHandlerFixture());
    const controller = new AbortController(); controller.abort();
    await expect(registry.execute('document.process', { units: 1 }, context({ signal: controller.signal }))).rejects.toThrow('JOB_CANCELLED');
    await expect(registry.execute('document.process', { units: 1 }, context({ deadline: Date.now() - 1 }))).rejects.toThrow('JOB_DEADLINE_EXCEEDED');
  });
  it('refuses a revoked lease/owner before checkpoints and before returning a result', async () => {
    let current = true;
    const assertCurrent = async () => { if (!current) throw new Error('lease revoked'); };
    const registry = new DocumentJobHandlerRegistry(); registry.register(createJobHandlerFixture());
    await expect(registry.execute('document.process', { units: 1 }, context({ assertCurrent,
      checkpoint: async () => { current = false; } }))).rejects.toThrow('lease revoked');
    current = false;
    await expect(registry.execute('document.process', { units: 1 }, context({ assertCurrent }))).rejects.toThrow('lease revoked');
  });
  it('does not turn cancellation during checkpoint persistence into a completed result', async () => {
    const controller = new AbortController(), registry = new DocumentJobHandlerRegistry(); registry.register(createJobHandlerFixture());
    await expect(registry.execute('document.process', { units: 1 }, context({ signal: controller.signal,
      checkpoint: async () => { controller.abort(); } }))).rejects.toThrow('JOB_CANCELLED');
  });
  it('permits separately fenced cleanup after cancellation/expiry, but not with a revoked lease', async () => {
    const registry = new DocumentJobHandlerRegistry(); registry.register(createJobHandlerFixture());
    const ctx = context(), { version, ownerId, jobId, generation, lease } = ctx;
    const cleanup = { version, ownerId, jobId, generation, lease, assertCurrent: async () => {} };
    await expect(registry.cleanup('document.process', cleanup)).resolves.toBeUndefined();
    await expect(registry.cleanup('document.process', { ...cleanup, assertCurrent: async () => { throw new Error('lease revoked'); } })).rejects.toThrow('lease revoked');
  });
  it('projects only minimal metadata from an already trusted matching commit receipt', async () => {
    const ctx = context(), receipt = { committed: true as const, ownerId: ctx.ownerId, jobId: ctx.jobId, generation: ctx.generation, lease: ctx.lease, resultVersion: 1 };
    const event = await jobCompletedFromReceipt(ctx, receipt);
    expect(event).toEqual({ ownerId: ctx.ownerId, jobId: ctx.jobId, resultVersion: 1 }); expect(Object.isFrozen(event)).toBe(true);
    for (const patch of [{ committed: false }, { ownerId: 'other' }, { jobId: 'other' }, { generation: 2 }, { lease: 'revoked' }, { resultVersion: 0 }]) {
      await expect(jobCompletedFromReceipt(ctx, { ...receipt, ...patch } as any)).rejects.toThrow('JOB_COMPLETION_INVALID');
    }
  });
});
