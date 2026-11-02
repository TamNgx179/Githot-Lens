process.send?.({ type: 'worker-progress', running: true, oldestMs: 0, maintenanceAgeMs: 0 });
process.on('SIGTERM', () => {});
// Deliberately block the consumer event loop; supervisor must live outside it.
while (true) {}
