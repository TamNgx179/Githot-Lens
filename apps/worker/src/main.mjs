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
import { RagIndexRepository } from '../../backend/dist/src/features/rag/rag.module.js';
import { createRagIndexHandler } from '../../backend/dist/src/features/rag/rag-index.handler.js';

const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn'] });
// Register in the existing singleton consumer only; never create a second document worker.
if (process.env.LENS_RAG_INDEX_ENABLED === 'true') {
  const embedder = app.get(EMBEDDING_PROVIDER);
  if (!embedder) { await app.close(); throw new Error('RAG_EMBEDDING_UNAVAILABLE'); }
  app.get(DocumentJobHandlerRegistry).register(createRagIndexHandler(embedder, app.get(RagIndexRepository)));
}
const worker = new CalendarWorkerRuntime(app.get(CalendarService), app.get(CalendarQuota), app.get(CalendarWebhook), app.get(CloudJobsService));
const running = await worker.start();
if (!running) {
  console.warn('WORKER_NOT_STARTED: Redis configuration missing or singleton already owned.');
  await app.close(); process.exitCode = 1;
} else {
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => { await worker.stop(); await app.close(); });
}
