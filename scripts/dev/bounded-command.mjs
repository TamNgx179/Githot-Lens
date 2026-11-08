import { spawn } from 'node:child_process';
/** Local acceptance command; kills only the process it spawned. No shell or command interpolation. */
export function runBounded(file, command, { timeout = 60_000, cwd } = {}) {
  if (!Number.isSafeInteger(timeout) || timeout < 1) return Promise.reject(new Error('Invalid timeout'));
  return new Promise((accept, reject) => {
    const child = spawn(file, command, { cwd, windowsHide: true, shell: false });
    let stdout = '', stderr = '', timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => { clearTimeout(timer);
      if (timedOut || code !== 0) reject(new Error(timedOut ? 'Operation timed out; acceptance incomplete' : `Command failed (${code}): ${stderr.slice(-2000)}`));
      else accept(stdout);
    });
  });
}
