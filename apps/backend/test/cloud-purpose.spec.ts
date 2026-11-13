import { describe, expect, it } from '@jest/globals';
import { workerPurposes } from '../src/features/document-jobs/cloud-purpose.js';
import { DocumentJobHandlerRegistry } from '../src/features/document-jobs/job-handler.registry.js';
import { createJobHandlerFixture } from '../src/features/document-jobs/fixtures/job-handler.fixture.js';

describe('purpose-specific worker proof', () => {
  const health = { owner: 'synthetic-owner', at: 100_000, maintenanceAgeMs: 0, running: true, purposes: ['calendar-draft'] };
  it('accepts only explicit purposes bound to a live singleton', () => {
    expect(workerPurposes('synthetic-owner', JSON.stringify(health), 100_000)).toEqual(['calendar-draft']);
  });
  it.each([null, '{}', '{broken', JSON.stringify({ ...health, owner: 'foreign' }),
    JSON.stringify({ ...health, at: 0 }), JSON.stringify({ ...health, at: 200_000 }),
    JSON.stringify({ ...health, maintenanceAgeMs: -1 }), JSON.stringify({ ...health, maintenanceAgeMs: 120_000 }),
    JSON.stringify({ ...health, running: false }), JSON.stringify({ ...health, purposes: undefined }),
    JSON.stringify({ ...health, purposes: ['calendar-draft', 'calendar-draft'] }),
    JSON.stringify({ ...health, purposes: ['unknown'] })])('refuses stale, old or malformed proof %#', raw => {
    expect(workerPurposes('synthetic-owner', raw, 100_000)).toEqual([]);
  });
  it('never treats a missing singleton or a generic kind as extraction support', () => {
    expect(workerPurposes(null, JSON.stringify(health), 100_000)).toEqual([]);
    const registry = new DocumentJobHandlerRegistry();
    const purposes = ['calendar-draft'] as const;
    registry.register(createJobHandlerFixture(), purposes);
    expect(registry.supports('document.process', 'extract-text')).toBe(false);
    expect(registry.purposes()).toEqual(['calendar-draft']);
    expect(() => (registry.purposes() as string[]).push('extract-text')).toThrow();
  });
  it('rejects a purpose registered under the wrong processor kind', () => {
    expect(() => new DocumentJobHandlerRegistry().register(createJobHandlerFixture(), ['rag-index'])).toThrow('JOB_HANDLER_INVALID');
  });
});
