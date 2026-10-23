import { BadRequestException, Controller, Delete, Get, Injectable, Module, OnModuleInit, Param, Query, Req, UseGuards } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import type { Principal } from '../auth/security/session.service.js';
import { SecurityModule } from '../auth/security/security.module.js';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import { MongoRagIndexStore } from './rag-index.store.js';
import { ragIndexStatus } from './rag-retriever.js';

/** Mongo-backed temporary index store shared by API (status/delete) and worker (`rag.index` handler). */
@Injectable()
export class RagIndexRepository extends MongoRagIndexStore implements OnModuleInit {
  constructor(@InjectConnection() connection: Connection) {
    super(connection.db!);
  }
  async onModuleInit() {
    await this.ensureIndexes();
  }
}

const DOCUMENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Owner-scoped status/delete for the mobile RagIndexClient. Indexing itself runs only as a cloud job. */
@Controller('rag/indexes')
@UseGuards(AccessTokenGuard)
export class RagController {
  constructor(private readonly store: RagIndexRepository) {}

  @Get(':documentId') status(@Req() req: { user: Principal }, @Param('documentId') documentId: string, @Query('version') version: string) {
    const parsed = Number(version);
    if (!DOCUMENT_ID.test(documentId) || !Number.isSafeInteger(parsed) || parsed < 1) throw new BadRequestException({ code: 'RAG_REF_INVALID' });
    return ragIndexStatus(this.store, req.user.userId, documentId, parsed);
  }

  /** Acknowledged only after Mongo deleted every version of this owner's document. */
  @Delete(':documentId') async remove(@Req() req: { user: Principal }, @Param('documentId') documentId: string) {
    if (!DOCUMENT_ID.test(documentId)) throw new BadRequestException({ code: 'RAG_REF_INVALID' });
    await this.store.deleteDocument(req.user.userId, documentId);
    return { deleted: true };
  }
}

@Module({ imports: [SecurityModule], controllers: [RagController], providers: [RagIndexRepository], exports: [RagIndexRepository] })
export class RagModule {}
