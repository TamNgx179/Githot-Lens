import type { mongo } from 'mongoose';
import { RagError } from './rag-index.js';
import type { RagIndex } from './rag.types.js';

/** Job that wrote an index; cleanup only removes what the same job (≤ its generation) wrote. */
export interface RagIndexWriter {
  jobId: string;
  generation: number;
}

export interface StoredRagIndex extends RagIndex {
  /** sha256 over ordered chunkId/page/checksum: same content + model = idempotent reuse. */
  contentHash: string;
  writer: RagIndexWriter;
}

/**
 * Temporary vector store (owner: Phát). One live index per owner/document: a newer version
 * replaces older ones so a stale version is never revived. Reads still check expiresAt; the TTL
 * index only does physical cleanup later (spec §2 TTL, E-34).
 */
export interface RagIndexStore {
  find(ownerId: string, documentId: string, version: number): Promise<StoredRagIndex | undefined>;
  /** Fenced write: refuses older document versions and stale generations of the same job. */
  save(index: StoredRagIndex): Promise<void>;
  /** Moves an identical index to a new job so the old job's cleanup cannot delete it. */
  adopt(ownerId: string, documentId: string, version: number, contentHash: string, writer: RagIndexWriter): Promise<boolean>;
  deleteByJob(ownerId: string, writer: RagIndexWriter): Promise<number>;
  deleteDocument(ownerId: string, documentId: string): Promise<number>;
  deleteOwner(ownerId: string): Promise<number>;
  /**
   * Physical cleanup for the worker sweep (week 5): expired indexes, plus live ones built with another
   * embedding model when `currentModel` is given (they can never be retrieved again, E-34). Bounded per call.
   */
  sweep(now: Date, currentModel?: string, limit?: number): Promise<RagSweepResult>;
}

export interface RagSweepResult {
  expired: number;
  staleModel: number;
}
export const RAG_SWEEP_LIMIT = 200;

const key = (ownerId: string, documentId: string, version: number) => `${ownerId}:${documentId}:${version}`;

type RagIndexDocument = StoredRagIndex & { _id: string };

export class MongoRagIndexStore implements RagIndexStore {
  readonly indexes: mongo.Collection<RagIndexDocument>;
  constructor(db: mongo.Db) {
    this.indexes = db.collection<RagIndexDocument>('rag_indexes');
  }

  async ensureIndexes(): Promise<void> {
    await this.indexes.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await this.indexes.createIndex({ ownerId: 1, documentId: 1, version: 1 });
    await this.indexes.createIndex({ ownerId: 1, 'writer.jobId': 1 });
  }

  async find(ownerId: string, documentId: string, version: number) {
    const found = await this.indexes.findOne({ _id: key(ownerId, documentId, version), ownerId });
    if (!found) return undefined;
    const { _id, ...index } = found;
    return index;
  }

  async save(index: StoredRagIndex) {
    // Cloud job admission serializes pending indexing jobs per owner until cleanup releases the reservation.
    const newer = await this.indexes.findOne(
      { ownerId: index.ownerId, documentId: index.documentId, version: { $gt: index.version } },
      { projection: { _id: 1 } },
    );
    if (newer) throw new RagError('STALE_WRITER', 'A newer document version owns this index.');

    const _id = key(index.ownerId, index.documentId, index.version);
    try {
      // A higher generation of this same job owns the slot: the filter misses and the upsert
      // collides on _id, so a late writer fails instead of overwriting the newer result.
      await this.indexes.replaceOne(
        { _id, $nor: [{ 'writer.jobId': index.writer.jobId, 'writer.generation': { $gt: index.writer.generation } }] },
        index,
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new RagError('STALE_WRITER', 'A newer job generation owns this index.');
      throw error;
    }
    await this.indexes.deleteMany({ ownerId: index.ownerId, documentId: index.documentId, version: { $lt: index.version } });
  }

  async adopt(ownerId: string, documentId: string, version: number, contentHash: string, writer: RagIndexWriter) {
    const result = await this.indexes.updateOne(
      { _id: key(ownerId, documentId, version), ownerId, contentHash, expiresAt: { $gt: new Date() },
        $nor: [{ 'writer.jobId': writer.jobId, 'writer.generation': { $gt: writer.generation } }] },
      { $set: { writer } },
    );
    return result.matchedCount === 1;
  }

  async deleteByJob(ownerId: string, writer: RagIndexWriter) {
    return (await this.indexes.deleteMany({ ownerId, 'writer.jobId': writer.jobId, 'writer.generation': { $lte: writer.generation } })).deletedCount;
  }

  async deleteDocument(ownerId: string, documentId: string) {
    return (await this.indexes.deleteMany({ ownerId, documentId })).deletedCount;
  }

  async deleteOwner(ownerId: string) {
    return (await this.indexes.deleteMany({ ownerId })).deletedCount;
  }

  async sweep(now: Date, currentModel?: string, limit = RAG_SWEEP_LIMIT): Promise<RagSweepResult> {
    // Ids first, then delete with the same condition: an index refreshed in between is kept.
    const remove = async (filter: mongo.Filter<RagIndexDocument>) => {
      const ids = (await this.indexes.find(filter, { projection: { _id: 1 } }).limit(limit).toArray()).map((d) => d._id);
      return ids.length ? (await this.indexes.deleteMany({ ...filter, _id: { $in: ids } })).deletedCount : 0;
    };
    const expired = await remove({ expiresAt: { $lte: now } });
    const staleModel = currentModel ? await remove({ expiresAt: { $gt: now }, embeddingModel: { $ne: currentModel } }) : 0;
    return { expired, staleModel };
  }
}

/** Single-process store for unit tests; same fencing/replacement rules as Mongo. */
export class MemoryRagIndexStore implements RagIndexStore {
  readonly items = new Map<string, StoredRagIndex>();
  constructor(private readonly now: () => number = Date.now) {}

  async find(ownerId: string, documentId: string, version: number) {
    return this.items.get(key(ownerId, documentId, version));
  }

  async save(index: StoredRagIndex) {
    const id = key(index.ownerId, index.documentId, index.version);
    const current = this.items.get(id);
    if (current && current.writer.jobId === index.writer.jobId && current.writer.generation > index.writer.generation) {
      throw new RagError('STALE_WRITER', 'A newer job generation owns this index.');
    }
    for (const stored of this.items.values()) {
      if (stored.ownerId === index.ownerId && stored.documentId === index.documentId && stored.version > index.version) {
        throw new RagError('STALE_WRITER', 'A newer document version owns this index.');
      }
    }
    this.items.set(id, index);
    for (const [k, v] of this.items) {
      if (v.ownerId === index.ownerId && v.documentId === index.documentId && v.version < index.version) this.items.delete(k);
    }
  }

  async adopt(ownerId: string, documentId: string, version: number, contentHash: string, writer: RagIndexWriter) {
    const current = this.items.get(key(ownerId, documentId, version));
    if (!current || current.contentHash !== contentHash || current.expiresAt.getTime() <= this.now()) return false;
    if (current.writer.jobId === writer.jobId && current.writer.generation > writer.generation) return false;
    current.writer = writer;
    return true;
  }

  async deleteByJob(ownerId: string, writer: RagIndexWriter) {
    return this.remove((v) => v.ownerId === ownerId && v.writer.jobId === writer.jobId && v.writer.generation <= writer.generation);
  }

  async deleteDocument(ownerId: string, documentId: string) {
    return this.remove((v) => v.ownerId === ownerId && v.documentId === documentId);
  }

  async deleteOwner(ownerId: string) {
    return this.remove((v) => v.ownerId === ownerId);
  }

  async sweep(now: Date, currentModel?: string, limit = RAG_SWEEP_LIMIT): Promise<RagSweepResult> {
    let budget = limit;
    const expired = this.remove((v) => v.expiresAt <= now && budget-- > 0);
    budget = limit;
    const staleModel = currentModel ? this.remove((v) => v.expiresAt > now && v.embeddingModel !== currentModel && budget-- > 0) : 0;
    return { expired, staleModel };
  }

  private remove(match: (v: StoredRagIndex) => boolean) {
    let count = 0;
    for (const [k, v] of this.items) if (match(v)) { this.items.delete(k); count++; }
    return count;
  }
}
