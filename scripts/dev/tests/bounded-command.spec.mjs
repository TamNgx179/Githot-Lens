import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBounded } from '../bounded-command.mjs';
test('passes literal arguments through without shell execution', async () => {
  const value = 'synthetic;$HOME $(not-a-command)';
  assert.equal(await runBounded(process.execPath,['-e','process.stdout.write(process.argv[1])',value]),value);
});
test('terminates its own stalled child within timeout and reports incomplete, never success', async () => {
  const start = Date.now();
  await assert.rejects(runBounded(process.execPath,['-e','setInterval(()=>{},1000)'],{timeout:200}),/timed out; acceptance incomplete/);
  assert.ok(Date.now()-start<10_000);
});
test('surfaces nonzero child and spawn errors', async () => {
  await assert.rejects(runBounded(process.execPath,['-e','process.exit(7)']),/Command failed \(7\)/);
  await assert.rejects(runBounded('lens-missing-test-command',[]));
});
