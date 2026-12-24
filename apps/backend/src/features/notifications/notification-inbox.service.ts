import { BadRequestException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { type Connection, mongo } from 'mongoose';
import { released, ZALO_COLLECTIONS, type ZaloDraft } from '../zalo-bot/zalo-bot.store.js';

type Completion = {
  _id: mongo.ObjectId;
  ownerId: string;
  jobId: string;
  createdAt: Date;
  readAt?: Date;
};

const retention = 30 * 86_400_000;
const pageSize = 30;

@Injectable()
export class NotificationInbox implements OnModuleInit {
  private readonly completions: mongo.Collection<Completion>;

  private readonly drafts: mongo.Collection<ZaloDraft>;

  constructor(@InjectConnection() connection: Connection) {
    this.drafts = connection.db!.collection<ZaloDraft>(ZALO_COLLECTIONS.drafts);
    this.completions = connection.db!.collection<Completion>('document_job_completions');
  }

  async onModuleInit() {
    await this.completions.createIndex({ ownerId: 1, _id: -1 });
    await this.completions.createIndex({ ownerId: 1, createdAt: 1, readAt: 1 });
  }

  private scope(ownerId: string) {
    return { ownerId, createdAt: { $gt: new Date(Date.now() - retention) } };
  }

  async list(ownerId: string, before?: string) {
    const scope = this.scope(ownerId);
    const cursor = before === undefined ? {} : { _id: { $lt: this.id(before) } };
    const [rows, unread, zalo] = await Promise.all([
      this.completions.find({ ...scope, ...cursor }, { projection: { jobId: 1, readAt: 1, createdAt: 1 } })
        .sort({ _id: -1 }).limit(pageSize + 1).toArray(),
      this.unread(scope),
      before === undefined ? this.zalo(ownerId) : undefined,
    ]);
    const page = rows.slice(0, pageSize);
    return {
      unread,
      next: rows.length > pageSize ? page[page.length - 1]._id.toHexString() : null,
      items: page.map(({ _id, jobId, createdAt, readAt }) => ({
        id: _id.toHexString(), jobId, createdAt: createdAt.toISOString(), read: Boolean(readAt),
      })),
      // Separate field, not counted in `unread`: apps up to 0.1.6 show every item as a document result.
      ...(zalo ? { zalo } : {}),
    };
  }

  /** Announced drafts that still wait in Calendar. Saving, discarding or unlinking removes them here too. */
  private async zalo(userId: string) {
    const rows = await this.drafts.find({ userId, push: { $exists: true }, expiresAt: { $gt: new Date() }, ...released() },
      { projection: { createdAt: 1, 'ask.until': 1, 'push.count': 1, approved: 1, readAt: 1 } }).sort({ createdAt: -1 }).limit(pageSize).toArray();
    return rows.map(row => ({ draftId: row._id, count: row.push!.count, confirmed: row.approved === true, read: Boolean(row.readAt),
      createdAt: new Date(Math.max(+row.createdAt, +(row.ask?.until ?? 0))).toISOString() }));
  }

  async readDraft(userId: string, draftId: string) {
    if (!/^[a-f0-9]{32}$/.test(draftId)) throw new BadRequestException();
    const result = await this.drafts.updateOne({ _id: draftId, userId, ...released() }, [{ $set: { readAt: { $ifNull: ['$readAt', '$$NOW'] } } }]);
    if (!result.matchedCount) throw new NotFoundException();
    return { ok: true };
  }

  async read(ownerId: string, id: string) {
    return this.mark(this.scope(ownerId), { _id: this.id(id) });
  }

  /**
   * A push names the job, not one inbox row. Completions are stored per (jobId, generation), so a
   * job that ran again has several rows; opening its push reads all of them.
   */
  async readJob(ownerId: string, jobId: string) {
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(jobId)) throw new BadRequestException();
    const scope = this.scope(ownerId);
    const result = await this.completions.updateMany({ ...scope, jobId }, [
      { $set: { readAt: { $ifNull: ['$readAt', '$$NOW'] } } },
    ]);
    if (!result.matchedCount) throw new NotFoundException();
    return { unread: await this.unread(scope) };
  }

  private async mark(scope: ReturnType<NotificationInbox['scope']>, key: { _id: mongo.ObjectId }) {
    const row = await this.completions.findOneAndUpdate({ ...scope, ...key }, [
      // Pipeline update keeps the first read time when the same row is read twice.
      { $set: { readAt: { $ifNull: ['$readAt', '$$NOW'] } } },
    ], { projection: { _id: 1 } });
    if (!row) throw new NotFoundException();
    return { unread: await this.unread(scope) };
  }

  private unread(scope: ReturnType<NotificationInbox['scope']>) {
    return this.completions.countDocuments({ ...scope, readAt: { $exists: false } });
  }

  private id(value: string) {
    if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) throw new BadRequestException();
    return new mongo.ObjectId(value);
  }
}
