import { supervise } from './supervisor.mjs';
const code = await supervise(new URL('./consumer.mjs', import.meta.url));
if (code !== 0) {
  // Compose restart policy is owned by deployment. Stay unhealthy with no consumer instead of
  // resetting this replacement budget in an automatic parent/container restart loop.
  console.error('WORKER_REPLACEMENTS_EXHAUSTED: operator restart required');
  await new Promise(resolve => {
    const timer = setInterval(() => {}, 60_000);
    const stop = () => { clearInterval(timer); process.off('SIGTERM', stop); process.off('SIGINT', stop); resolve(); };
    process.once('SIGTERM', stop); process.once('SIGINT', stop);
  });
}
