import { Module } from '@nestjs/common';
import { DocumentJobsModule } from './document-jobs.module.js';
import { CloudJobsService } from './cloud-jobs.service.js';
import { CloudJobsController } from './cloud-jobs.controller.js';
import { SecurityModule } from '../auth/security/security.module.js';
import { AiModule } from '../ai/ai.module.js';
@Module({ imports: [DocumentJobsModule, SecurityModule, ...(process.env.LENS_DOCUMENT_CALENDAR_ENABLED === 'true' ? [AiModule] : [])], controllers: [CloudJobsController],
  providers: [CloudJobsService], exports: [CloudJobsService] })
export class CloudJobsModule {}
