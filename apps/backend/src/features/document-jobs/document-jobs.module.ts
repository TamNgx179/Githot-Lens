import { Module } from '@nestjs/common';
import { DocumentJobHandlerRegistry } from './job-handler.registry.js';
@Module({ providers: [DocumentJobHandlerRegistry], exports: [DocumentJobHandlerRegistry] })
export class DocumentJobsModule {}
