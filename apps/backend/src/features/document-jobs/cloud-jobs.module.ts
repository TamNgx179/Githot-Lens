import { Module } from '@nestjs/common';
import { DocumentJobsModule } from './document-jobs.module.js';
import { CloudJobsService } from './cloud-jobs.service.js';
import { CloudJobsController } from './cloud-jobs.controller.js';
import { SecurityModule } from '../auth/security/security.module.js';
@Module({ imports: [DocumentJobsModule, SecurityModule], controllers: [CloudJobsController],
  providers: [CloudJobsService], exports: [CloudJobsService] })
export class CloudJobsModule {}
