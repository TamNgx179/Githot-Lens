import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../../backend/dist/src/app.module.js';
import { CalendarService } from '../../backend/dist/src/features/calendar/calendar.service.js';
import { CalendarQuota } from '../../backend/dist/src/features/calendar/calendar.quota.js';
import { CalendarWorkerRuntime } from '../../backend/dist/src/features/calendar/calendar.worker.js';
import { CalendarWebhook } from '../../backend/dist/src/features/calendar/calendar.webhook.js';
import { CloudJobsService } from '../../backend/dist/src/features/document-jobs/cloud-jobs.service.js';

const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn'] });
const worker = new CalendarWorkerRuntime(app.get(CalendarService), app.get(CalendarQuota), app.get(CalendarWebhook), app.get(CloudJobsService));
const running = await worker.start();
if (!running) {
  console.warn('WORKER_NOT_STARTED: Redis configuration missing or singleton already owned.');
  await app.close(); process.exitCode = 1;
} else {
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, async () => { await worker.stop(); await app.close(); });
}
