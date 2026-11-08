import { Module } from '@nestjs/common';
import { DocumentJobsModule } from './document-jobs.module.js';
import { CloudJobsService } from './cloud-jobs.service.js';
import { CloudJobsController } from './cloud-jobs.controller.js';
import { SecurityModule } from '../auth/security/security.module.js';
import { AiModule } from '../ai/ai.module.js';
import { CalendarModule } from '../calendar/calendar.module.js';
import { CloudAvailability } from './cloud-availability.service.js';
@Module({ imports: [DocumentJobsModule, SecurityModule, CalendarModule, ...(process.env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true' ? [AiModule] : [])], controllers: [CloudJobsController],
  providers: [CloudJobsService, CloudAvailability], exports: [CloudJobsService] })
export class CloudJobsModule {}
