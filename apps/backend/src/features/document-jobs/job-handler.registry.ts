import { Injectable } from '@nestjs/common';
import { assertJobContext, assertJobIdentity, JobHandlerError, type DocumentHandlerKind, type DocumentJobHandler, type JobExecutionContext, type JobCleanupContext } from './job-handler.contracts.js';
import { CLOUD_PURPOSES, purposeKind, type CloudPurpose } from './cloud-purpose.js';

type Registration = { purposes: readonly CloudPurpose[]; run(input: unknown, context: JobExecutionContext): Promise<unknown>; cleanup(context: JobCleanupContext): Promise<void> };
/** Composition boundary only. No consumer, retries, persistence, provider calls or default fake handlers. */
@Injectable()
export class DocumentJobHandlerRegistry {
  private readonly handlers = new Map<DocumentHandlerKind, Registration>();
  register<Input, Result>(handler: DocumentJobHandler<Input, Result>, purposes: readonly CloudPurpose[] = []): void {
    if (!handler || !['document.process', 'rag.index'].includes(handler.kind) || handler.version !== 1 ||
      typeof handler.parse !== 'function' || typeof handler.run !== 'function' || typeof handler.parseResult !== 'function' || typeof handler.cleanup !== 'function') throw new JobHandlerError('JOB_HANDLER_INVALID');
    if (this.handlers.has(handler.kind)) throw new JobHandlerError('JOB_HANDLER_DUPLICATE');
    if (!Array.isArray(purposes) || purposes.length > 3 || new Set(purposes).size !== purposes.length ||
      purposes.some(purpose => !CLOUD_PURPOSES.includes(purpose) || purposeKind(purpose) !== handler.kind)) throw new JobHandlerError('JOB_HANDLER_INVALID');
    // Capture methods now; consumers cannot replace a registered handler by mutating its object later.
    const parse = handler.parse.bind(handler), run = handler.run.bind(handler), parseResult = handler.parseResult.bind(handler), cleanup = handler.cleanup.bind(handler);
    this.handlers.set(handler.kind, { purposes: Object.freeze([...purposes]), run: async (input, context) => parseResult(await run(parse(input), context)), cleanup });
  }
  kinds(): readonly DocumentHandlerKind[] { return Object.freeze([...this.handlers.keys()]); }
  purposes(): readonly CloudPurpose[] { return Object.freeze([...this.handlers.values()].flatMap(handler => handler.purposes)); }
  supports(kind: DocumentHandlerKind, purpose: CloudPurpose) { return this.handlers.get(kind)?.purposes.includes(purpose) === true; }
  private find(kind: DocumentHandlerKind) {
    const handler = this.handlers.get(kind); if (!handler) throw new JobHandlerError('JOB_HANDLER_UNAVAILABLE'); return handler;
  }
  async execute(kind: DocumentHandlerKind, input: unknown, context: JobExecutionContext): Promise<unknown> {
    const handler = this.find(kind); await assertJobContext(context);
    if (context.purpose && !handler.purposes.includes(context.purpose)) throw new JobHandlerError('JOB_HANDLER_UNAVAILABLE');
    const guarded = Object.freeze({ ...context, checkpoint: async (value: unknown) => {
      await assertJobContext(context); await context.checkpoint(value); await assertJobContext(context);
    } });
    const result = await handler.run(input, guarded);
    await assertJobContext(context);
    // Caller still owes durable result/outbox commit. Returning a value is NOT succeeded/published.
    return result;
  }
  async cleanup(kind: DocumentHandlerKind, context: JobCleanupContext): Promise<void> {
    const handler = this.find(kind); await assertJobIdentity(context); await handler.cleanup(context); await assertJobIdentity(context);
  }
}
