// Local-only runner. Never log credentials or send test emails automatically.
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
let database;
if (!process.env.MONGODB_URI) {
  database = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' }, instanceOpts: [{ port: 27018, ip: '127.0.0.1' }] });
  process.env.MONGODB_URI = database.getUri('githot_lens_dev');
  console.log('Local development MongoDB replica set ready (temporary data, port 27018).');
}
const api = spawn(process.execPath, ['apps/backend/dist/src/main.js'], { cwd: root, env: process.env, stdio: 'inherit' });
let stopping = false;
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  if (api.exitCode === null) api.kill();
  if (database) await database.stop();
  process.exit(code);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
api.on('error', () => { console.error('Could not start backend.'); void stop(1); });
api.on('exit', code => void stop(code ?? 1));
