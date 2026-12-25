import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../backend/dist/src/app.module.js';
import { CalendarService } from '../../backend/dist/src/features/calendar/calendar.service.js';
import { CalendarQuota } from '../../backend/dist/src/features/calendar/calendar.quota.js';
import { CalendarWorkerRuntime } from '../../backend/dist/src/features/calendar/calendar.worker.js';
import { CalendarWebhook } from '../../backend/dist/src/features/calendar/calendar.webhook.js';
import { CloudJobsService } from '../../backend/dist/src/features/document-jobs/cloud-jobs.service.js';
import { DocumentJobHandlerRegistry } from '../../backend/dist/src/features/document-jobs/job-handler.registry.js';
import { EMBEDDING_PROVIDER } from '../../backend/dist/src/features/ai/ai.tokens.js';
import { AiGateway } from '../../backend/dist/src/features/ai/ai-gateway.service.js';
import { RagIndexRepository } from '../../backend/dist/src/features/rag/rag.module.js';
import { createRagIndexHandler } from '../../backend/dist/src/features/rag/rag-index.handler.js';
import { sweepRagIndexes } from '../../backend/dist/src/features/rag/rag-retriever.js';
import { createCalendarDocumentHandler } from '../../backend/dist/src/features/document-jobs/calendar-document.handler.js';
import { JobReadyPushDispatcher } from '../../backend/dist/src/features/notifications/job-ready-push.dispatcher.js';
import { ZaloDraftPushDispatcher } from '../../backend/dist/src/features/zalo-bot/zalo-draft-push.dispatcher.js';
import { AccountCleanupService } from '../../backend/dist/src/features/account-cleanup/account-cleanup.service.js';

async function startConsumer() {
const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn'] });
const registry = app.get(DocumentJobHandlerRegistry);
if (process.env.LENS_RAG_INDEX_ENABLED === 'true') {
  const embedder = app.get(EMBEDDING_PROVIDER);
  if (!embedder) { await app.close(); throw new Error('RAG_EMBEDDING_UNAVAILABLE'); }
  registry.register(createRagIndexHandler(embedder, app.get(RagIndexRepository)), ['rag-index']);
}
if (process.env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true') {
  const ai = app.get(AiGateway);
  if (ai.providerInfo && !ai.providerInfo.blocked) registry.register(createCalendarDocumentHandler(ai), ['calendar-draft']);
}
const worker = new CalendarWorkerRuntime(app.get(CalendarService), app.get(CalendarQuota), app.get(CalendarWebhook), app.get(CloudJobsService), app.get(AccountCleanupService));
let stopping = false, ready = false;
// Job-ready push (Phát): drains the completion outbox only while this process holds the worker singleton.
const push = app.get(JobReadyPushDispatcher), draftPush = app.get(ZaloDraftPushDispatcher);
const pushTimer = setInterval(() => { if (ready && !stopping) void worker.assertOwner().then(() => Promise.allSettled([push.drain(), draftPush.drain()])).catch(() => undefined); }, 5000);
// Expired / model-orphaned RAG indexes (Phát, week 5): bounded sweep every 5 minutes, only under the singleton.
// Counts only in the log line; never owner or document ids.
const ragStore = app.get(RagIndexRepository, { strict: false });
const ragEmbedder = process.env.LENS_RAG_INDEX_ENABLED === 'true' ? app.get(EMBEDDING_PROVIDER, { strict: false }) : null;
const ragSweep = () => { if (ready && !stopping) void worker.assertOwner().then(() => sweepRagIndexes(ragStore, ragEmbedder))
  .then((result) => { if (result.expired || result.staleModel) console.warn(`RAG_SWEEP expired=${result.expired} staleModel=${result.staleModel}`); }).catch(() => undefined); };
const ragTimer = setInterval(ragSweep, 5 * 60_000);
const ragFirst = setTimeout(ragSweep, 20_000);
const stop = async () => { if (stopping) return; stopping = true; clearInterval(timer); clearInterval(pushTimer); clearInterval(ragTimer); clearTimeout(ragFirst); await worker.stop(); await app.close(); };
const timer = setInterval(() => { if (ready && process.send) process.send({ type: 'worker-progress', ...worker.progress }); }, 1000);
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void stop(); });
// A killed worker leaves its 45 s singleton lock behind. Wait for that lock to expire instead of exiting:
// immediate exits would use up the supervisor's replacements in a few seconds and leave no consumer.
let started = await worker.start();
for (const deadline = Date.now() + 60_000; !started && !stopping && Date.now() < deadline;) {
  await new Promise(resolve => setTimeout(resolve, 3000));
  if (!stopping) started = await worker.start().catch(() => false);
}
if (!started) { console.warn('WORKER_NOT_STARTED'); await stop(); process.exitCode = 1; } else ready = true;
}
try { await startConsumer(); } catch { console.error('WORKER_BOOTSTRAP_FAILED'); process.exit(1); }
