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
