// Role layer aggregator: node role/fanout.mjs <spec json>
// Runs every target of a multi-target role at once, each as role/target.mjs, and prints one JSON line
// with the child envelopes in target order. It never retries and never judges a target: the adapter does.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TARGET_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'target.mjs');
const MIN_AGGREGATE_MS = 15000;
const MARGIN_MS = 10000;

const spec = JSON.parse(process.argv[2]);

if (spec.timeoutMs < MIN_AGGREGATE_MS) {
  process.stdout.write(`${JSON.stringify({ error: `aggregate budget ${spec.timeoutMs} ms is below the ${MIN_AGGREGATE_MS} ms minimum` })}\n`);
  process.exit(0);
}

function runTarget(t) {
  const budget = Math.min(t.timeoutMs ?? Infinity, spec.timeoutMs - MARGIN_MS);
  return new Promise((resolve) => {
    const base = { runner: t.runner, model: t.model };
    // The budget flag comes after the snapshot's own flags, so it wins.
    const child = spawn(process.execPath,
      [TARGET_SCRIPT, '--snapshot', JSON.stringify(t), 'rescue', '--timeout-ms', String(budget), '--', spec.task],
      { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CCP_JOBS_DIR: spec.jobsDir } });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.resume();
    child.on('error', (e) => resolve({ ...base, envelope: null, error: e.message }));
    child.on('close', (code, signal) => {
      const line = out.split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? '';
      try {
        resolve({ ...base, envelope: JSON.parse(line), error: null });
      } catch {
        resolve({ ...base, envelope: null, error: `child output unreadable (exit ${code}, signal ${signal})` });
      }
    });
  });
}

const results = await Promise.all(spec.targets.map(runTarget));
for (const r of results) {
  const label = r.model ? `${r.runner}/${r.model}` : r.runner;
  process.stderr.write(`[${label}] ${r.envelope?.error?.code ?? (r.envelope ? 'ok' : 'unreadable')} job=${r.envelope?.details?.job_id ?? r.envelope?.error?.details?.job_id ?? '-'}\n`);
}
process.stdout.write(`${JSON.stringify({ results })}\n`);
