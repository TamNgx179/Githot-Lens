import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const name = 'lens-calendar-test-' + randomUUID();
const docker = (...args) => spawnSync('docker', args, { encoding: 'utf8', windowsHide: true });
let created = false;
try {
  const server = createServer();
  await new Promise((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept); });
  const port = server.address().port; await new Promise((accept, reject) => server.close(error => error ? reject(error) : accept()));
  const result = docker('run', '-d', '--name', name, '--memory', '96m', '--tmpfs', '/data:rw,size=16m', '-p', `127.0.0.1:${port}:6379`,
    'redis:7.4.2-alpine', 'redis-server', '--appendonly', 'no', '--maxmemory', '64mb', '--maxmemory-policy', 'noeviction');
  if (result.status !== 0) throw new Error('Cannot start isolated Redis for Calendar tests. Start Docker Desktop first.');
  created = true;
  let ready = false;
  for (let count = 0; count < 20; count++) {
    const check = docker('exec', name, 'redis-cli', 'ping');
    if (check.status === 0 && check.stdout.trim() === 'PONG') { ready = true; break; }
    await new Promise(accept => setTimeout(accept, 250));
  }
  if (!ready) throw new Error('Isolated Calendar Redis did not become ready.');
  const child = spawn(process.execPath, ['--experimental-vm-modules', resolve(root, 'node_modules/jest/bin/jest.js'), '--runInBand', ...process.argv.slice(2)], {
    cwd: resolve(root, 'apps/backend'), stdio: 'inherit', windowsHide: true,
    env: { ...process.env, CALENDAR_TEST_REDIS_URL: `redis://127.0.0.1:${port}/0`, CALENDAR_TEST_ISOLATED: 'true' },
  });
  const code = await new Promise((accept, reject) => { child.once('error', reject); child.once('exit', code => accept(code ?? 1)); });
  process.exitCode = code;
} catch (error) { console.error(error.message); process.exitCode = 1; }
finally {
  // Exact random container created by this invocation, no volumes and no user database.
  if (created && docker('rm', '-f', '-v', name).status !== 0) { console.error('Could not remove isolated test Redis container: ' + name); process.exitCode = 1; }
}
