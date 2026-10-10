// Dev-only: credentials do runtime nạp; không đọc/ghi .env, không log mail/token.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, writeFile, unlink } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { createMailBridge, extractTunnelUrl } from './mail-bridge.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const apiPort = Number(process.env.PORT || 3000);
const bridge = createMailBridge(apiPort);
const statePath = new URL('../../.harness/runtime/mail-local.json', import.meta.url);
const executable = process.env.CLOUDFLARED_PATH || fileURLToPath(new URL('../../.harness/tools/cloudflared.exe', import.meta.url));
let tunnel, api, database, stopping = false, ownsState = false;
async function requireFreePort(port) {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', () => reject(new Error(`PORT ${port} đã được sử dụng; không dừng process khác.`)));
    probe.listen(port, '127.0.0.1', resolve);
  });
  await new Promise(resolve => probe.close(resolve));
}
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  tunnel?.kill(); api?.kill(); bridge.close(); bridge.closeAllConnections();
  await database?.stop();
  if (ownsState) await unlink(statePath).catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

try {
  if (!existsSync(new URL('../../apps/backend/dist/src/main.js', import.meta.url))) throw new Error('Chạy npm run api:build trước.');
  if (!process.env.SMTP_URL || !process.env.MAIL_FROM) throw new Error('Cần SMTP_URL và MAIL_FROM trong runtime env.');
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) throw new Error('PORT không hợp lệ.');
  await requireFreePort(apiPort);
  if (!process.env.MONGODB_URI) await requireFreePort(27018);
  await new Promise((resolve, reject) => { bridge.once('error', reject); bridge.listen(0, '127.0.0.1', resolve); });
  const bridgePort = bridge.address().port;
  tunnel = spawn(executable, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${bridgePort}`], { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  // Chỉ đọc URL công khai từ stdout; không chuyển nguyên log tunnel/headers sang console.
  const publicUrl = await new Promise((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('Không nhận được URL tunnel trong 60 giây.')), 60000);
    const accept = chunk => {
      buffer = (buffer + chunk.toString()).slice(-32768);
      const url = extractTunnelUrl(buffer);
      if (url) { clearTimeout(timer); resolve(url); }
    };
    tunnel.stdout.on('data', accept); tunnel.stderr.on('data', accept);
    tunnel.once('error', () => { clearTimeout(timer); reject(new Error('Không chạy được cloudflared; kiểm CLOUDFLARED_PATH.')); });
    tunnel.once('exit', () => { clearTimeout(timer); reject(new Error('Tunnel đã dừng trước khi sẵn sàng.')); });
  });
  tunnel.once('exit', () => { if (!stopping) { console.error('Tunnel stopped. Restart the local mail command.'); void stop(1); } });
  process.env.PUBLIC_AUTH_URL = `${publicUrl}/v1/auth/action`;
  if (!process.env.MONGODB_URI) {
    database = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: 'wiredTiger' }, instanceOpts: [{ port: 27018, ip: '127.0.0.1' }] });
    process.env.MONGODB_URI = database.getUri('githot_lens_dev');
    console.log('Local MongoDB is temporary; stopping this command removes dev data.');
  }
  api = spawn(process.execPath, ['apps/backend/dist/src/main.js'], { cwd: root, env: process.env, windowsHide: true, stdio: 'inherit' });
  api.once('error', () => void stop(1)); api.once('exit', () => { if (!stopping) void stop(1); });
  let ready = false;
  for (let attempt = 0; attempt < 60 && !stopping; attempt++) {
    try { const response = await fetch(`http://127.0.0.1:${apiPort}/v1/health/readiness`, { signal: AbortSignal.timeout(1000) }); ready = response.ok; } catch { /* startup */ }
    if (ready) break;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  if (!ready) throw new Error('Backend không sẵn sàng trong 60 giây.');
  await mkdir(new URL('../../.harness/runtime/', import.meta.url), { recursive: true });
  await writeFile(statePath, JSON.stringify({ publicAuthUrl: process.env.PUBLIC_AUTH_URL, apiPort, bridgePort, pid: process.pid }) + '\n');
  ownsState = true;
  console.log(`LOCAL_MAIL_READY: ${process.env.PUBLIC_AUTH_URL}`);
  console.log(`API loopback port ${apiPort}. Public tunnel exposes ONLY GET /v1/auth/action. Ctrl+C stops API/tunnel.`);
} catch (error) {
  // Thông báo cố định ở trên; không dump external errors có URI/credentials.
  console.error(error instanceof Error && /^(Chạy|Cần|PORT|Không|Tunnel|Backend)/.test(error.message) ? error.message : 'Local mail startup failed; check ports/network/configuration.');
  await stop(1);
}
