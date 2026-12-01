// Stub for every external CLI the role tests touch. No real CLI and no network.
//
// The harness installs a tiny wrapper named after the CLI (`codex`, `agy`,
// `claude`, or a declared runner such as `ok`) into the test bin directory;
// the wrapper imports this file and the wrapper's file name picks the behavior.
//
// Every call appends one JSON line to the file named by ROLE_STUB_LOG:
//   { name, argv, cwd, pid, ppid, session, jobsDir }
//
// Modes, picked by ROLE_STUB_MODE_<NAME> (name upper-cased):
//   codex   ok (default) | fail                        `login status` always succeeds
//   agy     ok | image | quota | badmodel | badmodel-mixed              `-p ping` always succeeds
//   claude  ok | notjson | unknownopt | stdin | e404 e401 e403 e429 e500 (add `-exit1` for exit code 1)
//   others  the name is the mode: ok | fail | hang | big | writer | peer
//
// Other environment variables:
//   ROLE_STUB_GATE            path; the working call waits (at most 10 s) until the file exists
//   ROLE_STUB_PEER_DIR        directory the `peer` mode uses for its marker files
//   ROLE_STUB_CLAUDE_VERSION  version `claude --version` reports (default 2.1.332)

import { appendFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const name = basename(process.argv[1]);
const argv = process.argv.slice(2);
const env = process.env;
const mode = env[`ROLE_STUB_MODE_${name.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`] || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = (s) => process.stdout.write(s);
const err = (s) => process.stderr.write(s);
// Output modes never call process.exit: a pipe write may still be pending.
const finish = (code = 0) => { process.exitCode = code; };
const valueOf = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };

if (env.ROLE_STUB_LOG) {
  appendFileSync(env.ROLE_STUB_LOG, JSON.stringify({
    name, argv, cwd: process.cwd(), pid: process.pid, ppid: process.ppid,
    session: env.CLAUDE_CODE_SESSION_ID ?? null, jobsDir: env.CCP_JOBS_DIR ?? null,
  }) + '\n');
}

async function gate() {
  for (let i = 0; env.ROLE_STUB_GATE && !existsSync(env.ROLE_STUB_GATE) && i < 200; i++) await sleep(50);
}
async function readStdin() {
  for await (const _ of process.stdin) { /* drain until EOF */ }
}

async function codex() {
  if (argv.includes('--version')) return out('codex-cli 0.130.0\n');
  if (argv[0] === 'login' && argv[1] === 'status') return err('Logged in using ChatGPT\n');
  await gate();
  if (mode === 'fail') { err('codex stub: failure\n'); return finish(3); }
  for (const ev of [
    { type: 'thread.started', thread_id: '11111111-1111-4111-8111-111111111111' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'codex stub response' } },
    { type: 'turn.completed', usage: { input_tokens: 120, cached_input_tokens: 20, output_tokens: 40 } },
  ]) out(JSON.stringify(ev) + '\n');
}

async function agy() {
  if (argv.includes('--version')) return out('agy version 1.5.20\n');
  const prompt = argv[argv.indexOf('-p') + 1] ?? '';
  if (prompt === 'ping') return out('pong\n');
  await gate();
  if (mode === 'image') return out('Image saved at /x/y.png\n');
  if (mode === 'quota') return out('quota exceeded\n');
  if (mode === 'badmodel') { err('error: invalid model selection (m1, m2)\n'); return finish(1); }
  // The model list agy appends can contain words that look like a quota or login failure.
  if (mode === 'badmodel-mixed') { err('error: invalid model selection (m1, m2; quota and rate limit apply; login required for m3)\n'); return finish(1); }
  out(`agy stub: ${prompt.slice(0, 20)}\n`);
}

async function claude() {
  if (argv.includes('--version')) return out(`${env.ROLE_STUB_CLAUDE_VERSION ?? '2.1.332'} (Claude Code)\n`);
  if (argv[0] === 'auth' && argv[1] === 'status') {
    // Built at run time so no e-mail literal sits in the source.
    return out(JSON.stringify({ loggedIn: true, email: ['canary', 'example.invalid'].join('@') }) + '\n');
  }
  if (mode === 'stdin') await readStdin();
  await gate();
  if (mode === 'unknownopt') { err("error: unknown option '--safe-mode'\n"); return finish(1); }
  if (mode === 'notjson') return out('not json\n');
  const failure = /^e(\d{3})(-exit1)?$/.exec(mode);
  if (failure) {
    out(JSON.stringify({ type: 'result', is_error: true, api_error_status: Number(failure[1]), result: 'claude stub error' }) + '\n');
    return finish(failure[2] ? 1 : 0);
  }
  // A number in the model name becomes input_tokens, so a test can tell calls apart by model.
  const n = Number(/\d+/.exec(valueOf('--model') ?? '')?.[0]);
  const usage = Number.isFinite(n)
    ? { input_tokens: n, output_tokens: 20 }
    : { input_tokens: 10, cache_creation_input_tokens: 18, cache_read_input_tokens: 7, output_tokens: 20 };
  out(JSON.stringify({ type: 'result', is_error: false, result: 'claude stub response', total_cost_usd: 0.01, usage }) + '\n');
}

// Declared runners: the name is the mode.
async function declared() {
  if (argv.includes('--version')) return out(`${name} 1.0.0\n`);
  if (name === 'peer') {
    const dir = env.ROLE_STUB_PEER_DIR;
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, String(process.pid)), '');
    for (let i = 0; i < 200 && readdirSync(dir).length < 2; i++) await sleep(50);
    if (readdirSync(dir).length < 2) return finish(4);
    return out('peer done\n');
  }
  await gate();
  if (name === 'fail') { err('runner stub: failure\n'); return finish(3); }
  if (name === 'hang') return void setTimeout(() => finish(5), 60000); // bounded so a missed kill cannot leave it forever
  if (name === 'big') return out('x'.repeat(1000) + '\n');
  if (name === 'writer') {
    writeFileSync(join(valueOf('--out'), 'a.png'), 'png');
    return out('wrote a.png\n');
  }
  out(`${argv[0] ?? ''}\n`);
}

await ({ codex, agy, claude }[name] ?? declared)();
