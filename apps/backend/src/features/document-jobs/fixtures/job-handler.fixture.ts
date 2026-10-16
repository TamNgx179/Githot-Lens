import { JobHandlerError, type DocumentHandlerKind, type DocumentJobHandler } from '../job-handler.contracts.js';

/** Composition fixture only. No AI, DB, queue consumer, files, or notification delivery. */
export function createJobHandlerFixture(kind: DocumentHandlerKind = 'document.process'): DocumentJobHandler<{ units: number }, { fixture: true; units: number }> {
  return {
    kind, version: 1,
    parse(input) {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'units') ||
        !Number.isSafeInteger((input as { units: number }).units) || (input as { units: number }).units < 0 || (input as { units: number }).units > 100)
        throw new JobHandlerError('JOB_HANDLER_INVALID');
      return { units: (input as { units: number }).units };
    },
    async run(input, context) { await context.checkpoint({ version: 1, completedUnits: input.units }); return { fixture: true, units: input.units }; },
    parseResult(value) {
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['fixture', 'units'].includes(key)) ||
        (value as { fixture: boolean }).fixture !== true || !Number.isSafeInteger((value as { units: number }).units) ||
        (value as { units: number }).units < 0 || (value as { units: number }).units > 100) throw new JobHandlerError('JOB_HANDLER_INVALID');
      return Object.freeze({ fixture: true, units: (value as { units: number }).units });
    },
    async cleanup(_context) { /* Nothing persisted by the fixture. */ },
  };
}
