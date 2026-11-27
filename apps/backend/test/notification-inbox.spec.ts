import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createConnection, type Connection } from 'mongoose';
import { NotificationInbox } from '../src/features/notifications/notification-inbox.service.js';

let mongo: MongoMemoryReplSet;
let connection: Connection;
let inbox: NotificationInbox;
beforeAll(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.24' } });
  connection = await createConnection(mongo.getUri()).asPromise();
  inbox = new NotificationInbox(connection);
  await inbox.onModuleInit();
});
afterAll(async () => { await connection?.close(); await mongo?.stop(); });

it('paginates owner history and persists idempotent reads without touching foreign or expired data', async () => {
  const completions = connection.db!.collection('document_job_completions');
  const now = Date.now();
  await completions.insertMany(Array.from({ length: 31 }, (_, index) => ({
    ownerId: 'owner', jobId: 'job-' + index, createdAt: new Date(now + index),
  })));
  const foreign = await completions.insertOne({ ownerId: 'other', jobId: 'foreign', createdAt: new Date(now) });
  await completions.insertOne({ ownerId: 'owner', jobId: 'expired', createdAt: new Date(now - 31 * 86_400_000) });
  const first = await inbox.list('owner');
  expect(first.unread).toBe(31);
  expect(first.items).toHaveLength(30);
  expect(first.items[0]).toMatchObject({ jobId: 'job-30', read: false });
  expect((await inbox.list('owner', first.next!)).items).toMatchObject([{ jobId: 'job-0' }]);
  await expect(inbox.read('owner', foreign.insertedId.toHexString())).rejects.toMatchObject({ status: 404 });
  await expect(inbox.readJob('owner', 'expired')).rejects.toMatchObject({ status: 404 });
  await expect(inbox.read('owner', first.items[0].id)).resolves.toEqual({ unread: 30 });
  await expect(inbox.readJob('owner', 'job-30')).resolves.toEqual({ unread: 30 });
  expect((await new NotificationInbox(connection).list('owner')).items[0].read).toBe(true);
  expect((await inbox.list('other')).unread).toBe(1);
});

it('reads every generation of a job from its push and keeps the first read time', async () => {
  const completions = connection.db!.collection('document_job_completions');
  const now = Date.now();
  const earlier = new Date(now - 60_000);
  await completions.insertMany([
    { ownerId: 'retry-owner', jobId: 'job-retry', generation: 1, createdAt: new Date(now - 2_000), readAt: earlier },
    { ownerId: 'retry-owner', jobId: 'job-retry', generation: 2, createdAt: new Date(now - 1_000) },
    { ownerId: 'retry-owner', jobId: 'job-retry', generation: 3, createdAt: new Date(now) },
    { ownerId: 'retry-owner', jobId: 'job-unrelated', generation: 1, createdAt: new Date(now) },
    { ownerId: 'retry-owner', jobId: 'job-retry', generation: 0, createdAt: new Date(now - 31 * 86_400_000) },
    { ownerId: 'retry-other', jobId: 'job-retry', generation: 1, createdAt: new Date(now) },
  ]);
  expect((await inbox.list('retry-owner')).unread).toBe(3);
  await expect(inbox.readJob('retry-owner', 'job-retry')).resolves.toEqual({ unread: 1 });
  const rows = await completions.find({ ownerId: 'retry-owner', jobId: 'job-retry' }).sort({ generation: 1 }).toArray();
  // The expired row is outside the inbox and is left alone.
  expect(rows.map(row => row.readAt !== undefined)).toEqual([false, true, true, true]);
  expect(rows[1].readAt).toEqual(earlier);
  expect((await inbox.list('retry-other')).unread).toBe(1);
  // Reading again is idempotent and never moves the first read time.
  await expect(inbox.readJob('retry-owner', 'job-retry')).resolves.toEqual({ unread: 1 });
  expect((await completions.findOne({ ownerId: 'retry-owner', jobId: 'job-retry', generation: 1 }))?.readAt).toEqual(earlier);
});

it('rejects malformed IDs before touching storage', async () => {
  await expect(inbox.readJob('owner', 'job with spaces')).rejects.toMatchObject({ status: 400 });
  await expect(inbox.readJob('owner', 'x'.repeat(81))).rejects.toMatchObject({ status: 400 });
  await expect(inbox.read('owner', 'not-an-object-id')).rejects.toMatchObject({ status: 400 });
  await expect(inbox.list('owner', 'zz')).rejects.toMatchObject({ status: 400 });
  await expect(inbox.readJob('owner', 'missing-job')).rejects.toMatchObject({ status: 404 });
});
