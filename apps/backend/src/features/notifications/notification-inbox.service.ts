import { BadRequestException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { type Connection, mongo } from 'mongoose';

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

  constructor(@InjectConnection() connection: Connection) {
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
    const [rows, unread] = await Promise.all([
      this.completions.find({ ...scope, ...cursor }, { projection: { jobId: 1, readAt: 1, createdAt: 1 } })
        .sort({ _id: -1 }).limit(pageSize + 1).toArray(),
      this.completions.countDocuments({ ...scope, readAt: { $exists: false } }),
    ]);
    const page = rows.slice(0, pageSize);
    return {
      unread,
      next: rows.length > pageSize ? page[page.length - 1]._id.toHexString() : null,
      items: page.map(({ _id, jobId, createdAt, readAt }) => ({
        id: _id.toHexString(), jobId, createdAt: createdAt.toISOString(), read: Boolean(readAt),
      })),
    };
  }

  async read(ownerId: string, id: string) {
    return this.mark(this.scope(ownerId), { _id: this.id(id) });
  }

  async readJob(ownerId: string, jobId: string) {
    if (!/^[a-zA-Z0-9-]{1,80}$/.test(jobId)) throw new BadRequestException();
    return this.mark(this.scope(ownerId), { jobId });
  }

  private async mark(scope: ReturnType<NotificationInbox['scope']>, key: { _id: mongo.ObjectId } | { jobId: string }) {
    const match = { ...scope, ...key };
    const row = await this.completions.findOneAndUpdate(match, [
      { $set: { readAt: { $ifNull: ['$readAt', '$$NOW'] } } },
    ], { projection: { _id: 1 } });
    if (!row) throw new NotFoundException();
    return { unread: await this.completions.countDocuments({ ...scope, readAt: { $exists: false } }) };
  }

  private id(value: string) {
    if (typeof value !== 'string' || !/^[a-f0-9]{24}$/i.test(value)) throw new BadRequestException();
    return new mongo.ObjectId(value);
  }
}
