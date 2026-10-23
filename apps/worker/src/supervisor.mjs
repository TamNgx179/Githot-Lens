import { fork } from 'node:child_process';

/** Independent event loop, one consumer child, stop-before-replace and finite retries. */
export async function supervise(entry, { startupMs = 90_000, silenceMs = 30_000, jobMs = 100_000, drainMs = 10_000,
  replacements = 3, checkMs = 1000, delayMs = 1000, onTransition = () => {} } = {}) {
  let stopping = false, child, escalation;
  const terminate = () => { if (!child || escalation) return; child.kill('SIGTERM'); escalation = setTimeout(() => child?.kill('SIGKILL'), drainMs); };
  const stop = () => { stopping = true; terminate(); };
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  try {
    for (let attempt = 0; attempt <= replacements; attempt++) {
      if (stopping) return 0;
      let received = false, healthy = true, oldestMs = 0, last = performance.now(); const started = last;
      child = fork(entry, [], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
      onTransition('started');
      child.on('message', value => { if (value?.type === 'worker-progress' && typeof value.running === 'boolean' && Number.isFinite(value.oldestMs)) {
        received = true; last = performance.now(); healthy = value.running && value.maintenanceAgeMs < 120_000; oldestMs = value.oldestMs;
      } });
      const timer = setInterval(() => {
        const now = performance.now();
        if ((!received && now - started > startupMs) || (received && (now - last > silenceMs || !healthy || oldestMs > jobMs))) terminate();
      }, checkMs);
      await new Promise(resolve => { child.once('error', terminate); child.once('close', resolve); });
      onTransition('closed');
      clearInterval(timer); clearTimeout(escalation); escalation = undefined; child = undefined;
      if (stopping) return 0;
      if (attempt < replacements) await new Promise(resolve => setTimeout(resolve, Math.min(30_000, delayMs * 2 ** attempt)));
    }
    return 1;
  } finally { process.off('SIGTERM', stop); process.off('SIGINT', stop); }
}
