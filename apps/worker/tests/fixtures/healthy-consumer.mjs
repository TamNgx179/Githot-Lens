setInterval(() => process.send?.({ type: 'worker-progress', running: true, oldestMs: 0, maintenanceAgeMs: 0 }), 20);
