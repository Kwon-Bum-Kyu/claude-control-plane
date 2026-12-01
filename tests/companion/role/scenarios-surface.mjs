// Public entry point role-companion.mjs, end to end: config files in, stub CLI argv and envelopes out.
// Multi-target roles are not run here (only their resolve-time errors); the multi-target scenarios cover them.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ok = { bin: 'ok', args: ['{task}'] };
const declared = (t, roleExtra = {}) => {
  t.install('ok');
  return { runners: { ok }, roles: { gen: { runner: 'ok', ...roleExtra } } };
};
const argvOf = (t, cli) => t.taskCalls(cli).map((c) => c.argv);
// The per-call job directory is part of some argv; compare with it masked.
const masked = (t, argv) => argv?.map((a) => a.replaceAll(t.sb.jobs, '<jobs>').replace(/<jobs>\/[0-9a-f-]{36}/, '<jobs>/<job>'));
/** The error envelope of a failed run, plus the checks every failure of the entry point must pass. */
function expectError(t, r, code, label) {
  t.ok(r.status !== 0, `${label}: exit code is not 0`, String(r.status));
  t.eq(r.env?.error?.code, code, `${label}: error.code`);
  t.eq(r.env?.exit_code, 1, `${label}: envelope exit_code`);
  t.eq(t.calls().length, 0, `${label}: no CLI ran (not even a probe)`);
}
const lines = (r) => r.stdout.split('\n').filter((l) => l.trim());

export const scenarios = [
  // ---- config files -------------------------------------------------------------------------------------------
  { name: 'config-e2e-global-only', async run(t) {
    t.install('codex');
    t.writeConfig('global', { roles: { review: { runner: 'codex', model: 'm1' } } });
    const r = t.runRole(['rescue', 'review', '--', 'task one']);
    t.eq(r.status, 0, 'exit code');
    t.eq(r.env?.details?.mode, 'codex', 'ran the codex adapter');
    t.eq(argvOf(t, 'codex').length, 1, 'codex ran once');
    t.ok(argvOf(t, 'codex')[0]?.includes('m1'), 'role model reached codex', JSON.stringify(argvOf(t, 'codex')));
  } },

  { name: 'config-e2e-project-only', async run(t) {
    t.install('codex');
    t.writeConfig('project', { roles: { review: { runner: 'codex', model: 'p1' } } });
    const r = t.runRole(['rescue', 'review', '--', 'task']);
    t.eq(r.status, 0, 'exit code');
    t.ok(argvOf(t, 'codex')[0]?.includes('p1'), 'project role model reached codex');
  } },

  { name: 'config-e2e-merge', async run(t) {
    t.install('codex');
    t.writeConfig('global', { roles: { review: { runner: 'codex', model: 'g1' }, other: { runner: 'codex', model: 'g2' } } });
    t.writeConfig('project', { roles: { review: { runner: 'codex', model: 'p1' } } });
    t.eq(t.runRole(['rescue', 'review', '--', 'a']).status, 0, 'overridden role runs');
    t.eq(t.runRole(['rescue', 'other', '--', 'b']).status, 0, 'global-only role runs');
    const [first, second] = argvOf(t, 'codex');
    t.ok(first?.includes('p1') && !first.includes('g1'), 'the project definition replaced the global one as a whole');
    t.ok(second?.includes('g2'), 'a role only in the global file is still available');
  } },

  { name: 'config-e2e-project-role-uses-global-runner', async run(t) {
    t.writeConfig('global', declared(t));
    t.writeConfig('project', { roles: { mine: { runner: 'ok' } } });
    const r = t.runRole(['rescue', 'mine', '--', 'hello']);
    t.eq(r.status, 0, 'exit code');
    t.eq(r.env?.details?.mode, 'runner', 'ran as a declared runner');
    t.eq(argvOf(t, 'ok'), [['hello']], 'the runner declared in the global file ran with the task');
  } },

  { name: 'config-e2e-none', async run(t) {
    t.install('codex');
    const r = t.runRole(['rescue', 'review', '--', 'x']);
    expectError(t, r, 'CCP-ROLE-002', 'no config file');
    const action = r.env?.error?.action ?? '';
    t.ok(action.includes(t.configPath('global')) && action.includes(t.configPath('project')), 'action names both config paths', action);
  } },

  { name: 'config-e2e-broken-global', async run(t) {
    t.install('codex');
    t.writeConfig('global', '{ "roles": ');
    t.writeConfig('project', { roles: { review: { runner: 'codex' } } });
    const r = t.runRole(['rescue', 'review', '--', 'x']);
    expectError(t, r, 'CCP-ROLE-001', 'broken global file');
    t.ok((r.env?.error?.message ?? '').includes(t.configPath('global')), 'message names the broken file');
    t.ok((r.env?.error?.action ?? '').includes('not used in its place'), 'action says the other file is not a substitute');
  } },

  { name: 'config-e2e-project-runners', async run(t) {
    t.install('codex', 'ok');
    t.writeConfig('project', { runners: { ok }, roles: { gen: { runner: 'ok' } } });
    const r = t.runRole(['rescue', 'gen', '--', 'x']);
    expectError(t, r, 'CCP-ROLE-003', 'runners in the project file');
    t.ok((r.env?.error?.message ?? '').includes(t.configPath('project')), 'message names the project file');
    t.ok((r.env?.error?.action ?? '').includes(t.configPath('global')) || (r.env?.error?.action ?? '').includes('~/.claude/ccp.json'), 'action points at the global file');
  } },

  // ---- errors that stop before any CLI runs ---------------------------------------------------------------------
  { name: 'surface-missing-role', async run(t) {
    t.install('codex');
    t.writeConfig('global', { roles: { review: { runner: 'codex' } } });
    for (const [args, label] of [[['rescue'], 'no argument'], [['rescue', '--', 'task'], 'role slot holds a flag'], [['rescue', 'Bad_Name', '--', 'task'], 'invalid role name']]) {
      expectError(t, t.runRole(args), 'CCP-ROLE-002', label);
    }
    // A role that is defined under an invalid name is still refused.
    t.writeConfig('global', { roles: { review: { runner: 'codex' }, Bad_Name: { runner: 'codex' } } });
    expectError(t, t.runRole(['rescue', 'Bad_Name', '--', 'task']), 'CCP-ROLE-002', 'defined role with an invalid name');
    const r = t.runRole(['rescue', 'nosuch', '--', 'x']);
    expectError(t, r, 'CCP-ROLE-002', 'undefined role');
    t.ok((r.env?.error?.action ?? '').includes('review'), 'action lists the defined roles', r.env?.error?.action);
    for (const sub of ['status', 'result', 'cancel']) {
      const e = t.runRole([sub]);
      t.eq(e.env?.error?.code, 'CCP-INVALID-001', `${sub} without a job id`);
    }
    const unknown = t.runRole(['bogus']);
    t.eq(unknown.env?.error?.code, 'CCP-INVALID-001', 'unknown subcommand');
    t.ok((unknown.env?.error?.action ?? '').includes('Usage:'), 'unknown subcommand shows the usage');
    t.eq(t.calls().length, 0, 'no CLI ran in any of these');
  } },

  { name: 'surface-config-errors-run-nothing', async run(t) {
    t.install('codex', 'agy', 'ok');
    t.writeConfig('global', {
      runners: { ok },
      roles: {
        undeclared: { runner: 'codex', temperature: 1 },
        blocked: { runner: 'codex', fallback_claude: true },
        blockedargs: { runner: 'ok', args: ['x'] },
        missingtpl: { runner: 'ok' },
        multi: { targets: [{ runner: 'codex' }] },
      },
    });
    t.writeConfig('project', { roles: { risky: { runner: 'codex', sandbox: 'danger-full-access' }, multi2: { targets: [{ runner: 'codex' }, { runner: 'agy', sandbox: true }] } } });
    for (const role of ['undeclared', 'blocked', 'blockedargs', 'multi', 'risky', 'multi2']) {
      // The message about the blocked key legitimately names it, so the harness's text check is off for that one.
      const r = t.runRole(['rescue', role, '--', 'x'], { check: role !== 'blocked' });
      expectError(t, r, 'CCP-ROLE-002', role);
      t.ok(!/"recovery":"fallback_claude"/.test(r.stdout), `${role}: no fallback recovery`);
    }
    t.writeConfig('global', { runners: { ok: { bin: 'ok', args: ['{style}', '{task}'] } }, roles: { missingtpl: { runner: 'ok' } } });
    expectError(t, t.runRole(['rescue', 'missingtpl', '--', 'x']), 'CCP-ROLE-002', 'unfilled template variable');
    const sandbox = (t.runRole(['rescue', 'risky', '--', 'x']).env?.error?.message) ?? '';
    t.ok(sandbox.includes(t.configPath('project')) && sandbox.includes('sandbox'), 'the project sandbox message names the file and the key', sandbox);
  } },

  { name: 'surface-snapshot-rejected', async run(t) {
    t.install('codex');
    t.writeConfig('global', { roles: { review: { runner: 'codex' } } });
    const r = t.runRole(['rescue', 'review', '--snapshot', '{}', '--', 'x']);
    expectError(t, r, 'CCP-INVALID-001', 'a snapshot given to the public entry point');
  } },

  // ---- resolution: built-in roles behave like a direct call -------------------------------------------------------
  { name: 'resolve-builtin-matches-direct', async run(t) {
    t.install('codex', 'agy');
    t.writeConfig('global', { roles: {
      cx: { runner: 'codex', model: 'm1', effort: 'high', sandbox: 'read-only' },
      agyon: { runner: 'antigravity', sandbox: true },
      agyoff: { runner: 'antigravity', sandbox: false, model: 'am1' },
    } });
    const pairs = [
      ['codex', ['rescue', 'cx', '--', 'task c'], ['codex', 'rescue', '--model', 'm1', '--effort', 'high', '--sandbox', 'read-only', '--', 'task c']],
      ['agy', ['rescue', 'agyon', '--', 'task a'], ['antigravity', 'rescue', '--sandbox', '--', 'task a']],
      ['agy', ['rescue', 'agyoff', '--', 'task b'], ['antigravity', 'rescue', '--model', 'am1', '--', 'task b']],
    ];
    for (const [stub, roleArgs, direct] of pairs) {
      const viaRole = t.runRole(roleArgs);
      const viaDirect = t.runCompanion(direct);
      t.eq(viaRole.status, 0, `${roleArgs[1]}: role exit code`);
      t.eq(viaDirect.status, 0, `${roleArgs[1]}: direct exit code`);
      const [a, b] = argvOf(t, stub).slice(-2);
      t.eq(masked(t, a), masked(t, b), `${roleArgs[1]}: the stub got the same argv by role and by direct call`);
      t.eq(viaRole.env?.details?.mode, viaDirect.env?.details?.mode, `${roleArgs[1]}: same envelope mode`);
    }
  } },

  { name: 'resolve-command-line-wins', async run(t) {
    t.install('codex', 'agy', 'claude', 'ok');
    t.writeConfig('global', { runners: { ok: { bin: 'ok', args: ['{model}', '{task}'] } }, roles: {
      cx: { runner: 'codex', model: 'role-model' },
      ag: { runner: 'antigravity', model: 'role-model' },
      cl: { runner: 'claude', model: 'role-model1' },
      dc: { runner: 'ok', model: 'role-model' },
    } });
    for (const [role, stub, pick] of [['cx', 'codex', (a) => a], ['ag', 'agy', (a) => a], ['cl', 'claude', (a) => a], ['dc', 'ok', (a) => a]]) {
      t.eq(t.runRole(['rescue', role, '--model', 'cli-model', '--', 'x']).status, 0, `${role}: exit code`);
      const argv = pick(argvOf(t, stub).at(-1) ?? []);
      t.ok(argv.includes('cli-model'), `${role}: the command-line model reached the CLI`, JSON.stringify(argv));
      t.ok(!argv.some((a) => a.includes('role-model')), `${role}: the role model did not`, JSON.stringify(argv));
    }
  } },

  { name: 'resolve-timeout-routing', async run(t) {
    t.install('codex');
    t.writeConfig('global', { roles: { slow: { runner: 'codex', timeout_ms: 7200000 }, mid: { runner: 'codex', timeout_ms: 20000 } } });
    const timeoutOf = (args) => {
      const r = t.runRole(['rescue', ...args, '--background', '--', 'x']);
      const meta = r.env?.job_id ? t.readMeta(r.env.job_id) : null;
      return meta?.params?.timeoutMs;
    };
    t.eq(timeoutOf(['mid']), 20000, 'role timeout_ms reaches the job');
    t.eq(timeoutOf(['slow']), 3600000, 'a value above the core limit is adjusted to it');
    t.eq(timeoutOf(['slow', '--timeout-ms', '9000']), 9000, 'the command line wins over the role');
  } },

  { name: 'surface-model-flag-without-value', async run(t) {
    t.install('codex', 'agy');
    t.writeConfig('global', { roles: { cx: { runner: 'codex' }, ag: { runner: 'antigravity' } } });
    for (const [role, cli, stub] of [['cx', 'codex', 'codex'], ['ag', 'antigravity', 'agy']]) {
      const viaRole = t.runRole(['rescue', role, '--model']);
      const direct = t.runCompanion([cli, 'rescue', '--model']);
      t.eq(viaRole.status, direct.status, `${cli}: same exit code`);
      t.eq(viaRole.env?.error?.code ?? null, direct.env?.error?.code ?? null, `${cli}: same error code`);
      t.eq(viaRole.env?.error?.message ?? null, direct.env?.error?.message ?? null, `${cli}: same message`);
      t.eq(argvOf(t, stub).length % 2, 0, `${cli}: the stub ran as many times by role as by direct call`);
    }
  } },

  // ---- the task text -----------------------------------------------------------------------------------------------
  { name: 'surface-task-verbatim', async run(t) {
    t.install('codex', 'ok');
    t.writeConfig('global', { runners: { ok }, roles: { review: { runner: 'codex' }, gen: { runner: 'ok' } } });
    const task = 'line one\n--model "quoted" -- $HOME `x` --background';
    const codex = (await t.importPlugin('scripts/adapters/codex.mjs')).default;
    t.eq(t.runRole(['rescue', 'review', '--', task]).status, 0, 'codex role exit code');
    t.eq(argvOf(t, 'codex')[0]?.at(-1), codex.buildArgs({ prompt: task }).at(-1), 'codex got the task as one argument, built by its adapter');
    t.eq(t.runRole(['rescue', 'gen', '--', task]).status, 0, 'declared role exit code');
    t.eq(argvOf(t, 'ok'), [[task]], 'the declared runner got the task unchanged');
  } },

  // ---- image roles are ordinary roles -------------------------------------------------------------------------------
  { name: 'image-role-same-argv', async run(t) {
    t.install('agy');
    t.writeConfig('global', { roles: { image: { runner: 'antigravity', model: 'img-model' } } });
    t.eq(t.runRole(['rescue', 'image', '--', 'draw a cat']).status, 0, 'role exit code');
    t.eq(t.runCompanion(['antigravity', 'rescue', '--model', 'img-model', '--', 'draw a cat']).status, 0, 'direct exit code');
    const [a, b] = argvOf(t, 'agy');
    t.eq(masked(t, a), masked(t, b), 'a role named image sends the same argv as the direct call');
  } },

  { name: 'image-role-passthrough', async run(t) {
    t.install('agy');
    t.writeConfig('global', { roles: { image: { runner: 'antigravity' } } });
    for (const [mode, sentence] of [['image', 'Image saved at /x/y.png'], ['quota', 'quota exceeded']]) {
      const r = t.runRole(['rescue', 'image', '--', 'draw'], { env: { ROLE_STUB_MODE_AGY: mode } });
      t.eq(r.status, 0, `${mode}: exit code`);
      t.ok((r.env?.summary ?? '').includes(sentence), `${mode}: the summary carries the CLI sentence`, r.env?.summary);
    }
    t.eq(argvOf(t, 'agy').length, 2, 'one call per run, nothing retried');
  } },

  { name: 'image-no-name-branch', async run(t) {
    const { readFileSync, readdirSync } = await import('node:fs');
    const files = [t.pluginPath('scripts/role-companion.mjs'), ...readdirSync(t.pluginPath('scripts/role')).map((f) => t.pluginPath(`scripts/role/${f}`))];
    for (const f of files) t.ok(!/image/i.test(readFileSync(f, 'utf8')), `${f.split('/').slice(-2).join('/')} has no image-specific code`);
  } },

  // ---- lookups ----------------------------------------------------------------------------------------------------
  { name: 'surface-lookup-without-config', async run(t) {
    t.install('codex');
    t.writeConfig('global', { ...declared(t), roles: { cx: { runner: 'codex' }, gen: { runner: 'ok' }, hung: { runner: 'ok' } } });
    t.install('hang');
    const cx = t.runRole(['rescue', 'cx', '--background', '--', 'a']).env?.job_id;
    const gen = t.runRole(['rescue', 'gen', '--background', '--', 'b']).env?.job_id;
    t.ok(cx && gen, 'both jobs accepted');
    t.ok(await t.waitJob(cx) && await t.waitJob(gen), 'both jobs finished');
    t.removeConfig('global');
    t.removeConfig('project');
    const before = t.calls().length;
    for (const [id, text] of [[cx, 'codex stub response'], [gen, 'b']]) {
      const st = t.runRole(['status', id]);
      t.eq(st.status, 0, `status ${id.slice(0, 8)}: exit code`);
      t.ok(JSON.stringify(st.env).includes('completed'), 'status shows completed');
      const res = t.runRole(['result', id]);
      t.eq(res.status, 0, 'result: exit code');
      t.ok((res.env?.summary ?? '').includes(text), 'result: the job output', res.env?.summary);
    }
    t.eq(t.calls().length, before, 'lookups ran no CLI');
    // cancel: a declared job that is still running, looked up after the config files are gone
    t.writeConfig('global', { runners: { hang: { bin: 'hang', args: ['{task}'] } }, roles: { h: { runner: 'hang' } } });
    const h = t.runRole(['rescue', 'h', '--background', '--', 'z']).env?.job_id;
    t.ok(await t.waitFor(() => t.calls('hang').length > 0, 10000), 'the long job started');
    t.removeConfig('global');
    const c = t.runRole(['cancel', h]);
    t.eq(c.status, 0, 'cancel: exit code');
    t.eq(c.env?.details?.state, 'cancelled', 'cancel: state');
    t.eq(t.readMeta(h).state, 'cancelled', 'job record is cancelled');
    t.ok(await t.waitGone(t.calls('hang').map((x) => x.pid)), 'the runner process is gone');
    const bad = t.runRole(['status', 'no-such-job']);
    t.eq(bad.env?.error?.code, 'CCP-JOB-001', 'unknown job id');
    t.eq(t.runRole(['status', '../x']).env?.error?.code, 'CCP-INVALID-001', 'a path-like job id is refused');
  } },

  { name: 'surface-lookup-damaged-record', async run(t) {
    const record = (id, meta) => {
      mkdirSync(join(t.sb.jobs, id), { recursive: true });
      writeFileSync(join(t.sb.jobs, id, 'meta.json'), typeof meta === 'string' ? meta : JSON.stringify(meta));
    };
    record('no-mode', { job_id: 'no-mode', state: 'completed' });
    record('path-mode', { job_id: 'path-mode', state: 'completed', mode: '../../etc/x' });
    record('bad-json', '{not json');
    for (const id of ['no-mode', 'path-mode', 'bad-json']) {
      for (const sub of ['status', 'result', 'cancel']) {
        const r = t.runRole([sub, id]);
        t.ok(r.status !== 0, `${id} ${sub}: fails`);
        t.eq(r.env?.error?.code, 'CCP-JOB-003', `${id} ${sub}: a damaged record is CCP-JOB-003`);
        t.eq(r.env?.details?.job_id, id, `${id} ${sub}: the job id is in the details`);
        t.ok(!r.stderr.includes('Error:'), `${id} ${sub}: no stack trace`, r.stderr.slice(0, 120));
      }
    }
    t.eq(t.calls().length, 0, 'no CLI ran');
  } },

  { name: 'surface-agy-cancel-matches-companion', async run(t) {
    t.install('agy');
    t.writeConfig('global', { roles: { ag: { runner: 'antigravity' } } });
    const id = t.runRole(['rescue', 'ag', '--background', '--', 'x']).env?.job_id;
    t.ok(await t.waitJob(id), 'job finished');
    const viaRole = t.runRole(['cancel', id]);
    const direct = t.runCompanion(['antigravity', 'cancel', id]);
    t.ok(viaRole.status !== 0, 'cancel is not available for antigravity');
    t.eq(viaRole.status, direct.status, 'same exit code');
    t.eq(viaRole.env, direct.env, 'same envelope');
  } },

  { name: 'surface-next-action', async run(t) {
    t.install('codex', 'agy', 'ok');
    t.writeConfig('global', { ...declared(t), roles: { cx: { runner: 'codex' }, ag: { runner: 'antigravity' }, gen: { runner: 'ok' } } });
    const nextOf = (role) => t.runRole(['rescue', role, '--background', '--', 'x']).env;
    const cx = nextOf('cx');
    const direct = t.runCompanion(['codex', 'rescue', '--background', '--', 'x']).env;
    t.eq(cx?.next_action?.replaceAll(cx.job_id, '<id>'), direct?.next_action?.replaceAll(direct.job_id, '<id>'), 'codex: same next_action as a direct call');
    const ag = nextOf('ag');
    const agDirect = t.runCompanion(['antigravity', 'rescue', '--background', '--', 'x']).env;
    t.eq(ag?.next_action?.replaceAll(ag.job_id, '<id>'), agDirect?.next_action?.replaceAll(agDirect.job_id, '<id>'), 'antigravity: same next_action as a direct call');
    const gen = nextOf('gen');
    t.eq(gen?.next_action, `Use /ccp:role-status ${gen?.job_id} to check progress, then /ccp:role-result ${gen?.job_id} when ready.`, 'declared: points at the role commands');
    t.eq(gen?.details?.mode, 'runner', 'declared: mode');
  } },

  // ---- background -------------------------------------------------------------------------------------------------
  { name: 'bg-builtin-config-changed', async run(t) {
    t.install('codex');
    t.writeConfig('global', { roles: { review: { runner: 'codex', model: 'm1' } } });
    const r = t.runRole(['rescue', 'review', '--background', '--', 'x'], { env: { ROLE_STUB_GATE: t.sb.gate } });
    const id = r.env?.job_id;
    t.ok(id, 'accepted');
    t.ok(await t.waitFor(() => t.calls('codex').some((c) => c.argv.includes('exec') || !c.argv.includes('--version')), 10000), 'the worker started the stub');
    t.writeConfig('global', { roles: { review: { runner: 'codex', model: 'm2' } } });
    t.removeConfig('project');
    t.openGate();
    t.ok(await t.waitJob(id), 'job finished');
    t.eq(t.readMeta(id).state, 'completed', 'completed');
    const argv = argvOf(t, 'codex')[0] ?? [];
    t.ok(argv.includes('m1') && !argv.includes('m2'), 'the stub ran with the model at accept time', JSON.stringify(argv));
    t.writeConfig('global', '{ broken');
    t.eq(t.runRole(['result', id]).status, 0, 'result works with a broken config file');
  } },

  { name: 'bg-single-job-id', async run(t) {
    t.writeConfig('global', declared(t, { timeout_ms: 20000 }));
    const r = t.runRole(['rescue', 'gen', '--background', '--', 'hi']);
    const id = r.env?.job_id;
    t.ok(id, 'accepted with one job id');
    t.eq(t.readMeta(id).params.timeoutMs, 20000, 'the role timeout_ms is the job timeout');
    t.eq(t.readMeta(id).mode, 'ok', 'the job record names the adapter');
    t.ok(await t.waitJob(id), 'finished');
    t.eq(t.runRole(['status', id]).status, 0, 'status by the same id');
    t.eq(t.runRole(['result', id]).env?.summary, 'hi', 'result by the same id');
    t.eq(t.runRole(['status', id]).env?.details?.runner, 'ok', 'status reports the runner');
  } },

  // ---- output ---------------------------------------------------------------------------------------------------
  { name: 'surface-output-is-one-envelope', async run(t) {
    t.install('codex');
    t.writeConfig('global', { ...declared(t), roles: { cx: { runner: 'codex' }, gen: { runner: 'ok' } } });
    const runs = [
      t.runRole(['rescue', 'cx', '--', 'x']), t.runRole(['rescue', 'gen', '--', 'x']), t.runRole(['rescue', 'cx', '--background', '--', 'x']),
      t.runRole(['rescue', 'nope', '--', 'x']), t.runRole(['bogus']), t.runRole(['status', 'missing']),
    ];
    for (const [i, r] of runs.entries()) {
      t.eq(lines(r).length, 1, `run ${i}: stdout is a single line`);
      t.ok(r.env !== null, `run ${i}: that line is an envelope`);
    }
    t.ok(!existsSync(join(t.sb.project, '_workspace/_jobs')), 'nothing written outside the jobs directory');
  } },

  { name: 'surface-no-retry-no-fallback', async run(t) {
    t.install('codex', 'fail');
    t.writeConfig('global', { runners: { fail: { bin: 'fail', args: ['{task}'] } }, roles: { cx: { runner: 'codex' }, bad: { runner: 'fail' } } });
    const a = t.runRole(['rescue', 'cx', '--', 'x'], { env: { ROLE_STUB_MODE_CODEX: 'fail' } });
    t.ok(a.status !== 0, 'codex failure is a failure');
    t.eq(a.env?.error?.code, 'CCP-CODEX-001', 'codex failure keeps its code');
    t.eq(argvOf(t, 'codex').length, 1, 'codex ran once');
    const b = t.runRole(['rescue', 'bad', '--', 'x']);
    t.eq(b.env?.error?.code, 'CCP-RUNNER-001', 'declared failure code');
    t.eq(argvOf(t, 'fail').length, 1, 'the declared runner ran once');
    t.eq([...new Set(t.taskCalls().map((c) => c.name))].sort(), ['codex', 'fail'], 'no other runner was tried');
  } },
];
