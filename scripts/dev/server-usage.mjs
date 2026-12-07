import { spawnSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Week 7: server resource log during trial sessions (Phát). Read-only: it only runs
 * `docker stats --no-stream`, `docker image ls`, `free -b` and `df -B1` on the host and appends one
 * JSON line per sample. No env, secrets, container logs or user data are read.
 *
 *   node scripts/dev/server-usage.mjs sample <log.jsonl> [--repo ghcr.io/<owner>/githot-lens-backend] [--label P05]
 *   node scripts/dev/server-usage.mjs summarize <log.jsonl>
 *
 * Run `sample` on the VPS (e.g. from cron every minute while sessions run), then copy the log.
 */
const UNITS = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9, tb: 1e12, kib: 1024, mib: 1024 ** 2, gib: 1024 ** 3, tib: 1024 ** 4 };

export function parseSize(text) {
  const match = /^\s*([\d.]+)\s*([a-z]*)\s*$/i.exec(String(text));
  if (!match) return null;
  const unit = UNITS[(match[2] || 'b').toLowerCase()];
  return unit ? Math.round(Number(match[1]) * unit) : null;
}

/** `docker stats --no-stream --format '{{json .}}'` → one record per container. */
export function parseDockerStats(output) {
  return output.split('\n').filter(line => line.trim()).map(line => {
    const row = JSON.parse(line);
    const [used, limit] = String(row.MemUsage ?? '').split('/');
    return { name: row.Name, cpuPercent: Number.parseFloat(row.CPUPerc) || 0, memBytes: parseSize(used), memLimitBytes: parseSize(limit) };
  });
}

/** `free -b`: the Mem and Swap lines. */
export function parseFree(output) {
  const line = name => output.split('\n').find(row => row.startsWith(`${name}:`))?.trim().split(/\s+/).slice(1).map(Number);
  const mem = line('Mem'), swap = line('Swap');
  if (!mem) throw new Error('Unexpected `free -b` output');
  return { memTotal: mem[0], memAvailable: mem[5] ?? mem[2], swapTotal: swap?.[0] ?? 0, swapUsed: swap?.[1] ?? 0 };
}

/** `df -B1 /`: second line. */
export function parseDf(output) {
  const columns = output.trim().split('\n').at(-1).trim().split(/\s+/);
  const [size, used, available] = columns.slice(1, 4).map(Number);
  if (![size, used, available].every(Number.isFinite)) throw new Error('Unexpected `df -B1` output');
  return { diskTotal: size, diskUsed: used, diskUsedPercent: Number(((used / size) * 100).toFixed(1)) };
}

const run = (command, args) => {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: 30_000 });
  if (result.status !== 0) throw new Error(`${command} ${args[0]} failed`);
  return result.stdout;
};

export function takeSample({ repo, label } = {}, exec = run, now = () => new Date()) {
  const sample = {
    at: now().toISOString(), label: label || null,
    containers: parseDockerStats(exec('docker', ['stats', '--no-stream', '--format', '{{json .}}'])),
    ...parseFree(exec('free', ['-b'])), ...parseDf(exec('df', ['-B1', '/'])),
  };
  if (repo) sample.lensImages = exec('docker', ['image', 'ls', repo, '--format', '{{.Repository}}:{{.Tag}}']).split('\n').filter(line => line.trim()).length;
  return sample;
}

const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
};
const stats = values => (values.length ? { p50: percentile(values, 0.5), p95: percentile(values, 0.95), max: Math.max(...values) } : null);

export function summarize(samples) {
  if (!samples.length) throw new Error('No samples');
  const names = [...new Set(samples.flatMap(sample => sample.containers.map(container => container.name)))].sort();
  const containers = Object.fromEntries(names.map(name => {
    const rows = samples.flatMap(sample => sample.containers.filter(container => container.name === name));
    return [name, { samples: rows.length, cpuPercent: stats(rows.map(row => row.cpuPercent)),
      memMiB: stats(rows.filter(row => row.memBytes !== null).map(row => Math.round(row.memBytes / 1024 ** 2))) }];
  }));
  const images = samples.map(sample => sample.lensImages).filter(Number.isInteger);
  return {
    samples: samples.length, from: samples[0].at, to: samples.at(-1).at, containers,
    host: {
      memAvailableMiBMin: Math.round(Math.min(...samples.map(sample => sample.memAvailable)) / 1024 ** 2),
      swapUsedMiBMax: Math.round(Math.max(...samples.map(sample => sample.swapUsed)) / 1024 ** 2),
      diskUsedPercentMax: Math.max(...samples.map(sample => sample.diskUsedPercent)),
    },
    // AC-13: at most 5 Lens images kept on the host. null = not sampled (no --repo).
    lensImagesMax: images.length ? Math.max(...images) : null,
    lensImagesWithinLimit: images.length ? Math.max(...images) <= 5 : null,
  };
}

export const parseLog = text => text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line));

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, path, ...rest] = process.argv.slice(2);
  const option = name => { const index = rest.indexOf(name); return index >= 0 ? rest[index + 1] : undefined; };
  try {
    if (!path || !['sample', 'summarize'].includes(command)) throw new Error('Usage: node scripts/dev/server-usage.mjs sample|summarize <log.jsonl> [--repo <image repo>] [--label <id>]');
    if (command === 'sample') await appendFile(path, `${JSON.stringify(takeSample({ repo: option('--repo'), label: option('--label') }))}\n`);
    else {
      const summary = summarize(parseLog(await readFile(path, 'utf8')));
      console.log(JSON.stringify(summary, null, 2));
      if (summary.lensImagesWithinLimit === false) process.exitCode = 1;
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
