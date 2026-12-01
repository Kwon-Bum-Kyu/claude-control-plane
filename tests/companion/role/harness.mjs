// Harness of the role tests. A scenario file exports `scenarios`, an array of
// `{ name, run }`; the runner (tests/companion/role-test.mjs) calls
// `run(t)` with a fresh test context `t`, built by createTest().
//
// Scenario file: tests/companion/role/scenarios-<name>.mjs, selected alone
// with `node tests/companion/role-test.mjs --file <name>`.
//
//   export const scenarios = [
//     { name: 'some-kebab-case-name', async run(t) {
//         t.install('codex');
//         t.writeConfig('global', { roles: { review: { runner: 'codex' } } });
//         const r = t.runRole(['rescue', 'review', '--', 'task text']);
//         t.eq(r.status, 0, 'exit code');
//         t.eq(t.taskCalls('codex').length, 1, 'codex ran once');
//     } },
//   ];
//
// Context `t` (every scenario runs in its own temp root; nothing of the real
// HOME, project or jobs directory is read or written):
//   t.sb                 { root, home, project, jobs, bin, peer, log, gate } absolute paths
//   t.ok(cond, label)    t.eq(actual, expected, label)   assertions; a failed one is recorded, the scenario goes on.
//                        A scenario with no assertion fails.
//   t.install(...names)  put stub CLIs on PATH (codex, agy, claude, or a declared-runner name such as ok, fail,
//                        hang, big, writer, peer). Behavior is described in stub-cli.mjs.
//   t.writeConfig(which, value)   'global' (HOME/.claude/ccp.json) or 'project' (project/.claude/ccp.json);
//                        value is an object (written as JSON) or a string (written as is)
//   t.removeConfig(which)         t.configPath(which)
//   t.runRole(args, opts)         run role-companion.mjs
//   t.runCompanion(args, opts)    run companion.mjs
//   t.runScript(rel, args, opts)  run any script under the plugin's scripts/ directory
//        opts: { env, cwd, timeoutMs, check }; check: false skips the recorded envelope checks. env entries override the child environment; undefined deletes one.
//        Returns { status, signal, stdout, stderr, env, ms }; `env` is the parsed envelope or null.
//        When the output holds an envelope, checks are recorded for you: a result or error envelope passes
//        validateEnvelope (the queued acknowledgement of a background job is not checked), stderr has no "[envelope-validate]", and no output contains "fallback_claude".
//   t.childEnv(extra)             the environment a child gets (built from scratch, parent environment not inherited)
//   t.calls(name) / t.taskCalls(name)   stub invocations of `name`: all / without version and auth probes
//   t.readMeta(jobId)    t.waitJob(jobId, ms)   job record / wait until it is completed, failed or cancelled
//   t.waitFor(fn, ms)    poll until fn() is truthy (returns its value, or null on timeout)
//   t.isAlive(pid)       t.waitGone(pids, ms)   process liveness (a zombie counts as gone)
//   t.openGate()         create sb.gate; stubs wait for it when the child env has ROLE_STUB_GATE = t.sb.gate
//   t.pluginPath(rel)    t.importPlugin(rel)    paths and modules of the plugin under test (ROLE_TEST_PLUGIN_ROOT overrides it)

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = process.env.ROLE_TEST_PLUGIN_ROOT
  ? resolve(process.env.ROLE_TEST_PLUGIN_ROOT)
  : resolve(HERE, '..', '..', '..', 'plugins', 'ccp');
const STUB_URL = pathToFileURL(join(HERE, 'stub-cli.mjs')).href;
const BIN_ENV = { codex: 'CCP_CODEX_BIN', agy: 'CCP_AGY_BIN', claude: 'CCP_CLAUDE_BIN' };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const pluginPath = (rel) => join(PLUGIN_ROOT, rel);
export const importPlugin = (rel) => import(pathToFileURL(pluginPath(rel)).href);
const { validateEnvelope } = await importPlugin('scripts/lib/envelope-validate.mjs');

export function isAlive(pid) {
  try { process.kill(pid, 0); } catch { return false; }
  const ps = spawnSync('/bin/ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  return !ps.stdout.trim().startsWith('Z');
}

export async function waitFor(fn, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) return null;
    await sleep(50);
  }
}

const PROBES = [(a) => a.includes('--version'), (a) => a[0] === 'login' && a[1] === 'status',
  (a) => a[0] === 'auth' && a[1] === 'status', (a) => a[0] === '-p' && a[1] === 'ping'];
const isProbe = (argv) => PROBES.some((p) => p(argv));

function parseEnvelope(stdout) {
  const text = stdout.trim();
  for (const candidate of [text, text.split('\n').filter(Boolean).at(-1) ?? '']) {
    try { const v = JSON.parse(candidate); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* next */ }
  }
  return null;
}

/** A fresh test context with its own temp root. Call t.cleanup() when done. */
export function createTest(name) {
  const root = mkdtempSync(join(tmpdir(), 'ccp-role-'));
  const sb = {
    root, home: join(root, 'home'), project: join(root, 'project'), jobs: join(root, 'jobs'),
    bin: join(root, 'bin'), peer: join(root, 'peer'), log: join(root, 'log.jsonl'), gate: join(root, 'gate'),
  };
  for (const d of [sb.home, sb.project, sb.jobs, sb.bin]) mkdirSync(d, { recursive: true });
  const res = { asserts: 0, failures: [] };

  const t = {
    name, sb, result: res, pluginPath, importPlugin, sleep, waitFor, isAlive,

    ok(cond, label, detail) {
      res.asserts += 1;
      if (!cond) res.failures.push(detail === undefined ? label : `${label}: ${detail}`);
      return !!cond;
    },
    eq(actual, expected, label) {
      return t.ok(isDeepStrictEqual(actual, expected), label,
        `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    },

    install(...names) {
      for (const n of names) {
        const file = join(sb.bin, n);
        // The wrapper has an absolute node shebang because PATH holds only sb.bin.
        writeFileSync(file, `#!${process.execPath}\nimport(${JSON.stringify(STUB_URL)});\n`);
        chmodSync(file, 0o755);
      }
    },
    configPath: (which) => join(which === 'global' ? sb.home : sb.project, '.claude', 'ccp.json'),
    writeConfig(which, value) {
      const p = t.configPath(which);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, typeof value === 'string' ? value : JSON.stringify(value));
    },
    removeConfig: (which) => rmSync(t.configPath(which), { force: true }),

    childEnv(extra = {}) {
      const env = {
        HOME: sb.home, PATH: sb.bin, CLAUDE_PROJECT_DIR: sb.project, CCP_JOBS_DIR: sb.jobs,
        CCP_CODEX_BIN: join(sb.bin, 'codex'), CCP_AGY_BIN: join(sb.bin, 'agy'), CCP_CLAUDE_BIN: join(sb.bin, 'claude'),
        ANTIGRAVITY_API_KEY: 'role-test', CLAUDE_CODE_SESSION_ID: 'role-test-session',
        ROLE_STUB_LOG: sb.log, ROLE_STUB_PEER_DIR: sb.peer,
      };
      for (const [k, v] of Object.entries(extra)) { if (v === undefined) delete env[k]; else env[k] = v; }
      return env;
    },

    runScript(rel, args = [], opts = {}) {
      const t0 = Date.now();
      const cwd = opts.cwd ?? sb.project;
      mkdirSync(cwd, { recursive: true });
      const r = spawnSync(process.execPath, [pluginPath(join('scripts', rel)), ...args], {
        cwd, env: t.childEnv(opts.env), encoding: 'utf8', timeout: opts.timeoutMs ?? 60000, maxBuffer: 64 * 1024 * 1024,
      });
      const out = { status: r.status, signal: r.signal, stdout: r.stdout ?? '', stderr: r.stderr ?? '', env: parseEnvelope(r.stdout ?? ''), ms: Date.now() - t0 };
      t.ok(!r.error, `${rel} could be started and finished in time`, r.error?.message);
      if (out.env && opts.check !== false) {
        const result = 'summary' in out.env || 'error' in out.env; // a background acceptance ack is neither
        if (result) {
          const v = validateEnvelope(out.env);
          t.ok(v.valid, `${rel}: envelope passes validateEnvelope`, v.errors?.join('; '));
        }
        t.ok(!out.stderr.includes('[envelope-validate]'), `${rel}: no envelope-validate warning`);
        t.ok(!(out.stdout + out.stderr).includes('fallback_claude'), `${rel}: no fallback_claude in the output`);
      }
      return out;
    },
    runRole: (args, opts) => t.runScript('role-companion.mjs', args, opts),
    runCompanion: (args, opts) => t.runScript('companion.mjs', args, opts),

    calls(cli) {
      if (!existsSync(sb.log)) return [];
      return readFileSync(sb.log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((c) => !cli || c.name === cli);
    },
    taskCalls: (cli) => t.calls(cli).filter((c) => !isProbe(c.argv)),

    readMeta: (id) => JSON.parse(readFileSync(join(sb.jobs, id, 'meta.json'), 'utf8')),
    waitJob: (id, ms = 15000) => waitFor(() => {
      try { const m = t.readMeta(id); return ['completed', 'failed', 'cancelled'].includes(m.state) ? m : null; } catch { return null; }
    }, ms),
    async waitGone(pids, ms = 5000) {
      return !!(await waitFor(() => pids.every((p) => !isAlive(p)), ms));
    },
    openGate: () => writeFileSync(sb.gate, ''),

    async cleanup() {
      for (const c of t.calls()) if (isAlive(c.pid)) { try { process.kill(c.pid, 'SIGKILL'); } catch { /* gone */ } }
      rmSync(root, { recursive: true, force: true });
    },
  };
  return t;
}
