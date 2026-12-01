// Scenarios of the built-in claude adapter, driven through `companion.mjs claude ...`
// against the claude stub. Run: node tests/companion/role-test.mjs --file claude

import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EMAIL = ['canary', 'example.invalid'].join('@'); // the stub's probe output carries this account address
const MODE = (m) => ({ ROLE_STUB_MODE_CLAUDE: m });
const KEY = { ANTHROPIC_API_KEY: 'k' }; // one of the three signals the rescue gate accepts
const rescue = (t, extra = [], env = {}, opts = {}) =>
  t.runCompanion(['claude', 'rescue', ...extra, '--', 'do the task'], { env: { ...KEY, ...env }, ...opts });
const adapter = async (t) => (await t.importPlugin('scripts/adapters/claude.mjs')).default;
const allFiles = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name));

export const scenarios = [
  { name: 'claude-adapter-passes-assert-adapter', async run(t) {
    const { assertAdapter } = await t.importPlugin('scripts/core/runtime.mjs');
    const a = await adapter(t);
    let thrown = null;
    try { assertAdapter(a); } catch (e) { thrown = e.message; }
    t.eq(thrown, null, 'assertAdapter accepts the claude adapter');
    t.eq(a.id, 'claude', 'adapter id');
    t.eq(a.version.min, '2.0.0', 'minimum version');
    t.eq(a.auth.successPattern, null, 'auth is judged by exit code');
    t.eq(a.auth.classifyProbeFailure({ status: 1 }), 'not_logged_in', 'exit 1 is not logged in');
    t.eq(a.auth.classifyProbeFailure({ status: null }), 'spawn_failed', 'no status is a spawn failure');
    t.eq(a.auth.classifyProbeFailure({ status: 0, error: new Error('x') }), 'spawn_failed', 'an error is a spawn failure');
    t.eq(a.classifyFailure({ stdout: '', stderr: '', error: { code: 'ENOENT' } }), 'CCP-CLAUDE-004', 'ENOENT means not installed');
  } },

  { name: 'claude-argv', async run(t) {
    t.install('claude');
    const a = await adapter(t);
    const full = rescue(t, ['--model', 'haiku', '--sandbox', 'plan']);
    t.eq(full.status, 0, 'exit code');
    const argv = t.taskCalls('claude')[0]?.argv ?? [];
    t.eq(argv.slice(0, -1), ['--safe-mode', '--model', 'haiku', '--permission-mode', 'plan', '-p', '--output-format', 'json', '--no-session-persistence', '--'], 'argv before the task');
    t.eq(argv.at(-1), a.buildArgs({ prompt: 'do the task' }).at(-1), 'task is the last element, with the output contract');
    t.ok(argv.at(-1).startsWith('do the task'), 'task text comes first');

    rescue(t);
    const bare = t.taskCalls('claude')[1]?.argv ?? [];
    t.ok(!bare.includes('--model'), 'no model pair when none was given');
    t.eq(bare.filter((x) => x === '--permission-mode').length, 1, 'exactly one permission pair when none was given');
    t.eq(bare[bare.indexOf('--permission-mode') + 1], 'manual', 'no value pins the mode to manual, not the user default');
    t.eq(bare.at(-2), '--', 'task follows the separator');

    t.runCompanion(['claude', 'rescue', '--', '--looks-like-an-option'], { env: KEY });
    const dash = t.taskCalls('claude')[2]?.argv ?? [];
    t.ok(dash.at(-1)?.startsWith('--looks-like-an-option') && dash.at(-2) === '--', 'a task starting with "-" stays after the separator');
  } },

  { name: 'claude-safe-mode-fixed', async run(t) {
    t.install('claude');
    for (const extra of [[], ['--model', 'haiku'], ['--sandbox', 'bypassPermissions']]) rescue(t, extra);
    const calls = t.taskCalls('claude');
    t.eq(calls.length, 3, 'three calls');
    t.ok(calls.every((c) => c.argv[0] === '--safe-mode'), '--safe-mode is the first argument every time');
    t.ok(calls.every((c) => !c.argv.includes('--bare')), '--bare is never passed');
  } },

  { name: 'claude-permission-modes', async run(t) {
    t.install('claude');
    for (const mode of ['plan', 'acceptEdits', 'bypassPermissions']) {
      const r = rescue(t, ['--sandbox', mode]);
      t.eq(r.status, 0, `${mode} accepted`);
      const argv = t.taskCalls('claude').at(-1)?.argv ?? [];
      t.eq(argv[argv.indexOf('--permission-mode') + 1], mode, `${mode} reaches the CLI`);
    }
    rescue(t, ['--sandbox', 'manual']);
    const explicit = t.taskCalls('claude').at(-1)?.argv ?? [];
    t.eq(explicit.filter((x) => x === '--permission-mode' || x === 'manual').length, 2, 'an explicit manual is passed once, not doubled');
    rescue(t, ['--sandbox']); // bare flag carries no value
    const bareFlag = t.taskCalls('claude').at(-1)?.argv ?? [];
    t.eq(bareFlag[bareFlag.indexOf('--permission-mode') + 1], 'manual', 'a bare --sandbox falls back to manual');
    const before = t.taskCalls('claude').length;
    const bad = rescue(t, ['--sandbox', 'bogus']);
    t.ok(bad.status !== 0, 'bogus mode fails');
    t.eq(bad.env?.error?.code, 'CCP-INVALID-001', 'bogus mode error code');
    t.eq(t.taskCalls('claude').length, before, 'bogus mode never runs the CLI');
  } },

  { name: 'claude-parse-ok', async run(t) {
    t.install('claude');
    const r = rescue(t, ['--model', 'haiku']);
    t.eq(r.status, 0, 'exit code');
    t.eq(r.env?.summary, 'claude stub response', 'summary is the result text');
    t.eq(r.env?.tokens, { input: 35, cached: 7, output: 20, estimated: false }, 'tokens');
    t.eq(r.env?.details?.mode, 'claude', 'mode');
    t.eq(r.env?.details?.cost_usd, 0.01, 'cost_usd');
    t.eq(r.env?.details?.model, 'haiku', 'model');
    t.ok(r.env?.result_path, 'foreground run keeps a result file');
  } },

  { name: 'claude-not-json', async run(t) {
    t.install('claude');
    const r = rescue(t, [], MODE('notjson'));
    t.ok(r.status !== 0, 'fails');
    t.eq(r.env?.error?.code, 'CCP-CLAUDE-002', 'error code');
    t.eq(r.env?.error?.recovery, 'retry', 'recovery');
  } },

  { name: 'claude-api-errors', async run(t) {
    t.install('claude');
    const a = await adapter(t);
    const want = { 404: 'CCP-CLAUDE-003', 401: 'CCP-CLAUDE-006', 403: 'CCP-CLAUDE-006', 429: 'CCP-CLAUDE-007', 500: 'CCP-CLAUDE-001' };
    for (const [status, code] of Object.entries(want)) {
      for (const suffix of ['', '-exit1']) {
        const r = rescue(t, [], MODE(`e${status}${suffix}`));
        t.ok(r.status !== 0, `${status}${suffix} fails`);
        t.eq(r.env?.error?.code, code, `${status}${suffix} error code`);
        t.eq(r.env?.error?.recovery, a.errors[code].recovery, `${status}${suffix} recovery`);
      }
    }
  } },

  { name: 'claude-unknown-option', async run(t) {
    t.install('claude');
    const r = rescue(t, [], MODE('unknownopt'));
    t.ok(r.status !== 0, 'fails');
    t.eq(r.env?.error?.code, 'CCP-CLAUDE-005', 'error code');
    t.eq(r.env?.error?.recovery, 'user_action_required', 'recovery');
  } },

  { name: 'claude-missing-binary', async run(t) {
    const r = rescue(t); // claude is not installed: the spawn fails with ENOENT
    t.ok(r.status !== 0, 'fails');
    t.eq(r.env?.error?.code, 'CCP-CLAUDE-004', 'error code');
    const setup = t.runCompanion(['claude', 'setup'], { env: KEY });
    t.ok(setup.status !== 0, 'setup fails too');
    t.eq(setup.env?.error?.code, 'CCP-CLAUDE-004', 'setup not-installed code');
  } },

  { name: 'claude-setup', async run(t) {
    t.install('claude');
    const old = t.runCompanion(['claude', 'setup'], { env: { ...KEY, ROLE_STUB_CLAUDE_VERSION: '1.9.9' } });
    t.ok(old.status !== 0, 'a too-old version fails');
    t.eq(old.env?.error?.code, 'CCP-CLAUDE-005', 'too-old code');
    t.eq(old.env?.details?.claude_version, '1.9.9', 'reports the installed version');

    const ok = t.runCompanion(['claude', 'setup'], { env: { ...KEY, ROLE_STUB_CLAUDE_VERSION: '2.1.332' } });
    t.eq(ok.status, 0, 'a new enough version succeeds');
    t.eq(ok.env?.summary, 'Claude CLI 2.1.332 authentication verified.', 'summary has no probe output');
    t.eq(ok.env?.details?.claude_version, '2.1.332', 'success details');

    const blob = ok.stdout + ok.stderr + old.stdout + old.stderr + allFiles(t.sb.jobs).map((f) => readFileSync(f, 'utf8')).join('');
    t.ok(!blob.includes(EMAIL), 'the account address from the probe output appears nowhere');
    t.ok(t.calls('claude').some((c) => c.argv[0] === 'auth'), 'the stub did print the address (auth status was probed)');
  } },

  { name: 'claude-detect-gate', async run(t) {
    t.install('claude');
    const none = rescue(t, [], { ANTHROPIC_API_KEY: undefined });
    t.ok(none.status !== 0, 'no signal fails');
    t.eq(none.env?.error?.code, 'CCP-CLAUDE-006', 'error code');
    t.eq(t.calls('claude').length, 0, 'the CLI was not called');

    const cfg = join(t.sb.root, 'cfg');
    mkdirSync(cfg);
    const env = { ANTHROPIC_API_KEY: undefined };
    t.eq(rescue(t, [], KEY).status, 0, 'API key signal');
    t.eq(rescue(t, [], { ...env, CLAUDE_CONFIG_DIR: cfg }).status, 0, 'config dir signal');
    t.eq(t.taskCalls('claude').length, 2, 'both ran the CLI');
    mkdirSync(join(t.sb.home, '.claude'), { recursive: true });
    t.eq(rescue(t, [], env).status, 0, 'home config dir signal');
    t.eq(t.taskCalls('claude').length, 3, 'all three ran the CLI');
  } },

  { name: 'claude-session-inherited', async run(t) {
    t.install('claude');
    rescue(t);
    const bg = rescue(t, ['--background']);
    const id = bg.env?.job_id;
    t.ok(id && await t.waitJob(id), 'background job finished');
    const calls = t.taskCalls('claude');
    t.eq(calls.length, 2, 'two runs');
    t.ok(calls.every((c) => c.session === 'role-test-session'), 'the session id reaches the CLI in both modes');
  } },

  { name: 'claude-stdin-closed', async run(t) {
    t.install('claude');
    const fg = rescue(t, [], MODE('stdin'));
    t.eq(fg.status, 0, 'foreground exit code');
    t.ok(fg.ms < 3000, 'foreground does not wait for stdin', `${fg.ms} ms`);
    const bg = rescue(t, ['--background'], MODE('stdin'));
    const meta = bg.env?.job_id && await t.waitJob(bg.env.job_id, 3000);
    t.eq(meta?.state, 'completed', 'background finishes within 3 seconds');
  } },

  { name: 'claude-stdin-closed-when-parent-stdin-open', async run(t) {
    t.install('claude');
    // The test harness's own stdin is already at EOF, so only a parent whose stdin pipe stays open can show whether the CLI is cut off from it.
    const child = spawn(process.execPath, [t.pluginPath('scripts/companion.mjs'), 'claude', 'rescue', '--', 'do the task'], {
      cwd: t.sb.project, env: t.childEnv({ ...KEY, ...MODE('stdin') }), stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.resume();
    const t0 = Date.now();
    const code = await new Promise((resolve) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); resolve('timeout'); }, 5000);
      child.on('close', (c) => { clearTimeout(timer); resolve(c); });
    });
    t.eq(code, 0, 'the run ends on its own while the parent stdin stays open');
    t.ok(Date.now() - t0 < 3000, 'it does not wait for stdin', `${Date.now() - t0} ms`);
    t.ok(out.includes('claude stub response'), 'the reply was returned');
  } },

  { name: 'claude-bin-search-order', async run(t) {
    t.install('claude');
    const noVar = { CCP_CLAUDE_BIN: undefined };
    const onPath = rescue(t, [], noVar);
    t.eq(onPath.status, 0, 'found on PATH when nothing else is set');
    // Move the stub to the per-user install location and take it off PATH.
    const local = join(t.sb.home, '.local', 'bin');
    mkdirSync(local, { recursive: true });
    copyFileSync(join(t.sb.bin, 'claude'), join(local, 'claude'));
    rmSync(join(t.sb.bin, 'claude'));
    const before = t.taskCalls('claude').length;
    const viaLocal = rescue(t, [], noVar);
    t.eq(viaLocal.status, 0, 'found in ~/.local/bin/claude when PATH has none');
    t.eq(t.taskCalls('claude').length, before + 1, 'the CLI there ran');
    rmSync(join(local, 'claude'));
    const none = rescue(t, [], noVar);
    t.eq(none.env?.error?.code, 'CCP-CLAUDE-004', 'nowhere: not installed');
  } },

  { name: 'claude-lookup-corrupt-record', async run(t) {
    const id = 'corrupt-job';
    mkdirSync(join(t.sb.jobs, id), { recursive: true });
    writeFileSync(join(t.sb.jobs, id, 'meta.json'), '{not json');
    for (const sub of ['status', 'result']) {
      const r = t.runCompanion(['claude', sub, id]);
      t.ok(r.status !== 0, `${sub}: fails`);
      t.eq(r.env?.error?.code, 'CCP-JOB-003', `${sub}: an unreadable record is CCP-JOB-003`);
    }
    t.eq(t.runCompanion(['claude', 'status', 'no-such-job']).env?.error?.code, 'CCP-JOB-001', 'a missing record stays CCP-JOB-001');
  } },
];
