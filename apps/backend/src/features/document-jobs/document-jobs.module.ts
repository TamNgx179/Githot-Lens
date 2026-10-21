import { Module } from '@nestjs/common';
import { DocumentJobHandlerRegistry } from './job-handler.registry.js';
/** Independent composition contract; consumers can use it without a database or HTTP server. */
@Module({ providers: [DocumentJobHandlerRegistry], exports: [DocumentJobHandlerRegistry] })
export class DocumentJobsModule {}
