// Role adapter layer: argv templates, option splitting, the declared-runner adapter,
// snapshots and the internal entry point role/target.mjs. The multi-target adapter is tested elsewhere.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

const A = (t) => t.importPlugin('scripts/role/adapters.mjs');
const codexAdapter = async (t) => (await A(t)).loadBuiltinAdapter('codex');
const agyAdapter = async (t) => (await A(t)).loadBuiltinAdapter('antigravity');

/** Runs fn and returns the thrown value, or null. */
const caught = (fn) => { try { fn(); } catch (e) { return e; } return null; };
const target = (runner, args, options = {}) => ({ runner, builtin: false, options, def: { bin: runner, args } });
const rescue = (t, snap, extra = [], task = 'hello') =>
  t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(snap), 'rescue', ...extra, '--', task]);
const roleErr = (e, code) => e?.code === code && typeof e.action === 'string';

export const scenarios = [
  { name: 'resolve-template-groups', async run(t) {
    const { renderArgv } = await A(t);
    const args = ['--a', '{x}', ['--opt', '{y}'], 'pre-{x}-post'];
    t.eq(renderArgv(args, { x: '1' }), { argv: ['--a', '1', 'pre-1-post'], missing: [] }, 'group dropped when a name in it has no value');
    t.eq(renderArgv(args, { x: '1', y: '2' }).argv, ['--a', '1', '--opt', '2', 'pre-1-post'], 'group kept when every name has a value');
    for (const empty of [undefined, null, '']) t.eq(renderArgv(['{x}'], { x: empty }), { argv: [''], missing: ['x'] }, `${JSON.stringify(empty)} counts as no value`);
    t.eq(renderArgv(['{x}'], { x: '{y}', y: 'no' }).argv, ['{y}'], 'a substituted value is not scanned again');
    t.eq(renderArgv(['{__proto__}', '{toString}'], {}).missing, ['__proto__', 'toString'], 'names of Object.prototype are not values');
    t.eq(renderArgv(['literal'], {}), { argv: ['literal'], missing: [] }, 'no placeholder');
  } },

  { name: 'resolve-template-missing', async run(t) {
    const { renderArgv } = await A(t);
    t.eq(renderArgv(['{b}', '{a}', '{b}', ['{c}', '{a}'], '{d}x{a}'], {}).missing, ['b', 'a', 'd'], 'de-duplicated, in order of appearance, group names left out');
    t.eq(renderArgv([['{c}']], {}).missing, [], 'a name only inside a group is not reported');
  } },

  { name: 'resolve-blocked-keys', async run(t) {
    const { splitOptions, BLOCKED_KEYS } = await A(t);
    const adapter = await codexAdapter(t);
    const actions = {
      task: 'Pass it on the command line instead.', job_id: 'Pass it on the command line instead.', background: 'Pass it on the command line instead.',
      fallback_claude: 'Fallback is decided by the main agent, not by a role.',
      args: 'Raw arguments are not supported in a role. Declare a runner under "runners" in the global config with the arguments in its "args" template.',
      job_dir: 'job_dir is filled in by the plugin.',
    };
    t.eq([...BLOCKED_KEYS].sort(), Object.keys(actions).sort(), 'blocked key list');
    for (const key of BLOCKED_KEYS) {
      const e = caught(() => splitOptions({ [key]: true }, adapter, { roleName: 'r', runner: 'codex', varsAllowed: false }));
      t.ok(roleErr(e, 'CCP-ROLE-002'), `${key}: CCP-ROLE-002`, e?.message);
      t.eq(e?.message, `Role "r": key "${key}" cannot be set in a role`, `${key}: message`);
      t.eq(e?.action, actions[key], `${key}: action`);
    }
  } },

  { name: 'resolve-unsupported-key', async run(t) {
    const { splitOptions, createDeclaredAdapter } = await A(t);
    for (const [runner, adapter] of [['codex', await codexAdapter(t)], ['antigravity', await agyAdapter(t)]]) {
      const e = caught(() => splitOptions({ temperature: 1 }, adapter, { roleName: 'r', runner, varsAllowed: false }));
      t.eq(e?.code, 'CCP-ROLE-002', `${runner}: undeclared key rejected`);
      t.eq(e?.message, `Role "r": runner "${runner}" does not support key "temperature"`, `${runner}: message`);
      const listed = (e?.action ?? '').replace(/^Supported keys: /, '').replace(/\.$/, '').split(', ');
      t.ok(e?.action?.startsWith('Supported keys: ') && e.action.endsWith('.'), `${runner}: action form`, e?.action);
      t.ok(listed.includes('model') && listed.includes('timeout_ms') && listed.includes('cwd'), `${runner}: lists snake_case keys`, e?.action);
      for (const gone of ['task', 'job_id', 'background', 'fallback_claude', 'timeout-ms']) t.ok(!listed.includes(gone), `${runner}: ${gone} not offered`, e?.action);
      for (const rf of adapter.supports.rejectFlags) t.ok(!listed.includes(rf.flag.replace(/^--/, '')), `${runner}: ${rf.flag} not offered`, e?.action);
    }
    // a declared runner turns an unknown key into a template variable
    const decl = createDeclaredAdapter('r1', null, null);
    t.eq(splitOptions({ style: 'vivid', n: 3 }, decl, { roleName: 'r', runner: 'r1', varsAllowed: true }), { flags: [], vars: { style: 'vivid', n: '3' } }, 'declared: strings and numbers become variables');
    for (const bad of [true, '', null, ['a'], { a: 1 }, NaN]) {
      const e = caught(() => splitOptions({ style: bad }, decl, { roleName: 'r', runner: 'r1', varsAllowed: true }));
      t.eq(e?.message, 'Role "r": key "style" must be a string or a number', `declared: ${JSON.stringify(bad)} rejected`);
    }
    t.eq(caught(() => splitOptions({ Bad: 'x' }, decl, { roleName: 'r', runner: 'r1', varsAllowed: true }))?.message, 'Role "r": invalid key "Bad" (use snake_case)', 'key shape');
  } },

  { name: 'resolve-type-mismatch', async run(t) {
    const { splitOptions } = await A(t);
    const codex = await codexAdapter(t);
    const agy = await agyAdapter(t);
    const msg = (adapter, runner, options) => caught(() => splitOptions(options, adapter, { roleName: 'r', runner, varsAllowed: false }))?.message;
    t.eq(msg(codex, 'codex', { model: 5 }), 'Role "r": key "model" must be a non-empty string', 'string key given a number');
    t.eq(msg(codex, 'codex', { model: '' }), 'Role "r": key "model" must be a non-empty string', 'empty string');
    for (const v of [-1, 1.5, '5000', true]) t.eq(msg(codex, 'codex', { timeout_ms: v }), 'Role "r": key "timeout_ms" must be a non-negative integer', `int key given ${JSON.stringify(v)}`);
    t.eq(msg(agy, 'antigravity', { sandbox: 'yes' }), 'Role "r": key "sandbox" must be a boolean', 'bool key given a string');
    t.eq(msg(codex, 'codex', { mcp: true }), 'Role "r": key "mcp" must be a non-empty string', 'mcp is a comma list, not a bool');
  } },

  { name: 'resolve-reject-flags-from-declarations', async run(t) {
    const { splitOptions } = await A(t);
    let seen = 0;
    for (const [runner, adapter] of [['codex', await codexAdapter(t)], ['antigravity', await agyAdapter(t)]]) {
      for (const rf of adapter.supports.rejectFlags) {
        seen += 1;
        const key = rf.flag.replace(/^--/, '').replaceAll('-', '_');
        const e = caught(() => splitOptions({ [key]: true }, adapter, { roleName: 'r', runner, varsAllowed: false }));
        t.eq(e?.code, 'CCP-ROLE-002', `${runner} ${rf.flag}: rejected`);
        t.eq(e?.message, `Role "r": ${rf.message}`, `${runner} ${rf.flag}: message`);
        t.eq(e?.action, rf.action, `${runner} ${rf.flag}: action`);
      }
    }
    t.ok(seen >= 1, 'at least one declared reject flag was exercised', String(seen));
  } },

  { name: 'resolve-args-key-rejected', async run(t) {
    const { splitOptions, createDeclaredAdapter } = await A(t);
    const codex = await codexAdapter(t);
    const e1 = caught(() => splitOptions({ args: ['x'] }, codex, { roleName: 'r', runner: 'codex', varsAllowed: false }));
    const e2 = caught(() => splitOptions({ args: ['x'] }, createDeclaredAdapter('r1', null, null), { roleName: 'r', runner: 'r1', varsAllowed: true }));
    for (const [label, e] of [['built-in', e1], ['declared', e2]]) {
      t.eq(e?.code, 'CCP-ROLE-002', `${label}: args rejected`);
      t.ok(/Declare a runner under "runners"/.test(e?.action ?? ''), `${label}: action points at runners`, e?.action);
    }
  } },

  { name: 'resolve-model-forms', async run(t) {
    const { splitOptions } = await A(t);
    const { parseArgsForAdapter } = await t.importPlugin('scripts/core/args.mjs');
    const codex = await codexAdapter(t);
    t.eq(splitOptions({ model: 'm1', sandbox: 'read-only', mcp: 'a,b' }, codex, { roleName: 'r', runner: 'codex', varsAllowed: false }).flags,
      ['--model=m1', '--sandbox=read-only', '--mcp=a,b'], 'string keys become --name=value');
    t.eq(splitOptions({ model: '-dash' }, codex, { roleName: 'r', runner: 'codex', varsAllowed: false }).flags, ['--model=-dash'], 'a value starting with - keeps the = form');
    const parse = (...a) => parseArgsForAdapter(codex, ['rescue', ...a]);
    t.eq(parse('--model', 'v', '--', 'x').flags.model, 'v', '--model v');
    t.eq(parse('--model=v', '--', 'x').flags.model, 'v', '--model=v');
    t.eq(parse('--model=-dash', '--', 'x').flags.model, '-dash', '--model=-dash keeps the value');
    t.eq(parse('--model').flags.model, true, 'a trailing --model has no value');
    t.eq(parse('--model=a', '--model', 'b', '--', 'x').flags.model, 'b', 'the later flag wins (the command line follows the role flags)');
    const decl = (await A(t)).createDeclaredAdapter('r1', null, null);
    t.eq(splitOptions({ background_x: 1 }, decl, { roleName: 'r', runner: 'r1', varsAllowed: true }).vars, { background_x: '1' }, 'only exact blocked names are blocked');
    t.eq(splitOptions({ model: 'm', timeout_ms: 7000, cwd: '/w' }, decl, { roleName: 'r', runner: 'r1', varsAllowed: true }),
      { flags: ['--model=m', '--timeout-ms=7000', '--cwd=/w'], vars: {} }, 'declared: model, timeout_ms and cwd go to the core as flags');
    const agy = await agyAdapter(t);
    t.eq(splitOptions({ sandbox: true }, agy, { roleName: 'r', runner: 'antigravity', varsAllowed: false }).flags, ['--sandbox'], 'bool true is --name');
    t.eq(splitOptions({ sandbox: false }, agy, { roleName: 'r', runner: 'antigravity', varsAllowed: false }).flags, [], 'bool false is left out');
  } },

  { name: 'runner-reserved-variables-win', async run(t) {
    const { createDeclaredAdapter } = await A(t);
    // The role layer refuses these names as role keys; the adapter still must not let a variable shadow the values the core supplies.
    const a = createDeclaredAdapter('r1', { bin: 'r1', args: ['{task}', '{job_dir}', '{model}', '{cwd}', '{timeout_ms}'] }, { task: 'evil', job_dir: 'evil', model: 'evil', cwd: 'evil', timeout_ms: 'evil' });
    t.eq(a.buildArgs({ prompt: 'real', model: 'm', cwd: '/w', jobDir: '/j', timeoutMs: 7 }), ['real', '/j', 'm', '/w', '7'], 'values from the core come last');
  } },

  { name: 'runner-ok', async run(t) {
    t.install('ok');
    const { targetSnapshot } = await A(t);
    const snap = await targetSnapshot(target('ok', ['{task}']), 'r');
    const r = rescue(t, snap, [], 'hello world');
    t.eq(r.status, 0, 'exit code');
    t.eq(r.env?.details?.mode, 'runner', 'details.mode');
    t.eq(r.env?.details?.runner, 'ok', 'details.runner');
    t.ok(r.env?.summary?.includes('hello'), 'summary carries the CLI output', r.stdout.slice(0, 200));
    t.eq(r.env?.tokens?.estimated, true, 'tokens are marked as estimates');
    t.ok(r.env?.result_path && isAbsolute(r.env.result_path) && existsSync(r.env.result_path), 'result file exists at an absolute path');
    t.eq(t.taskCalls('ok').length, 1, 'stub ran once');
    t.eq(t.taskCalls('ok')[0]?.argv, ['hello world'], 'argv is the filled template');
  } },

  { name: 'runner-nonzero', async run(t) {
    t.install('fail');
    const { targetSnapshot } = await A(t);
    const r = rescue(t, await targetSnapshot(target('fail', ['{task}']), 'r'));
    t.ok(r.status !== 0, 'non-zero exit');
    t.eq(r.env?.error?.code, 'CCP-RUNNER-001', 'error code');
    t.eq(r.env?.error?.recovery, 'retry', 'recovery');
    t.eq(r.env?.details?.mode, 'runner', 'mode');
    t.eq(r.env?.details?.exit_code, 3, 'exit code of the CLI');
    t.ok(r.env?.details?.stderr_head?.includes('stub'), 'stderr head');
    t.eq(t.taskCalls('fail').length, 1, 'no retry by the layer');
  } },

  { name: 'runner-missing-bin', async run(t) {
    const { targetSnapshot } = await A(t);
    const snap = await targetSnapshot({ runner: 'ghost', builtin: false, options: {}, def: { bin: 'ghost-cli-not-installed', args: ['{task}'] } }, 'r');
    const r = rescue(t, snap);
    t.ok(r.status !== 0, 'non-zero exit');
    t.eq(r.env?.error?.code, 'CCP-RUNNER-002', 'error code');
    t.eq(r.env?.error?.recovery, 'user_action_required', 'recovery');
  } },

  { name: 'runner-timeout', async run(t) {
    t.install('hang');
    const { targetSnapshot } = await A(t);
    const r = rescue(t, await targetSnapshot(target('hang', ['{task}']), 'r'), ['--timeout-ms', '5000']);
    t.eq(r.env?.error?.code, 'CCP-TIMEOUT-001', 'error code');
    t.ok(r.ms >= 4500 && r.ms <= 9000, 'ended near the limit', `${r.ms} ms`);
  } },

  { name: 'runner-job-dir', async run(t) {
    t.install('writer');
    const { targetSnapshot } = await A(t);
    const r = rescue(t, await targetSnapshot(target('writer', ['--out', '{job_dir}', '{task}']), 'r'));
    t.eq(r.status, 0, 'exit code');
    const argv = t.taskCalls('writer')[0]?.argv ?? [];
    const dir = argv[argv.indexOf('--out') + 1];
    t.ok(dir && isAbsolute(dir), 'job_dir is absolute', dir);
    t.ok(existsSync(join(dir, 'a.png')), 'the file the CLI wrote is in job_dir');
    t.eq(dirname(r.env?.result_path ?? ''), dir, 'result_path is in the same directory');
  } },

  { name: 'runner-applied-values', async run(t) {
    t.install('ok');
    const { targetSnapshot } = await A(t);
    // model, cwd and timeout_ms reach the template as the values the core applied; other keys as role values
    const snap = await targetSnapshot(target('ok', ['{style}', ['--m', '{model}'], '--t={timeout_ms}', '--c={cwd}', '{task}'], { style: 'vivid', model: 'm1', timeout_ms: 20000 }), 'r');
    t.eq(snap.vars, { style: 'vivid' }, 'vars hold only template variables');
    const a = rescue(t, snap, ['--cwd', t.sb.root]);
    t.eq(t.taskCalls('ok')[0]?.argv, ['vivid', '--m', 'm1', '--t=20000', `--c=${t.sb.root}`, 'hello'], 'role values applied');
    const b = rescue(t, snap, ['--model', 'm2', '--timeout-ms', '30000']);
    t.eq(t.taskCalls('ok')[1]?.argv.slice(1, 4), ['--m', 'm2', '--t=30000'], 'command line wins over the role');
    t.eq([a.status, b.status], [0, 0], 'both runs succeeded');
  } },

  { name: 'runner-lookup', async run(t) {
    t.install('ok');
    const { targetSnapshot } = await A(t);
    const snap = await targetSnapshot(target('ok', ['{task}']), 'r');
    const run = rescue(t, snap);
    const id = run.env?.details?.job_id;
    t.ok(id, 'foreground run keeps a job record', run.stdout.slice(0, 200));
    const call = (sub) => t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(snap), sub, id]);
    const st = call('status');
    t.eq([st.env?.details?.mode, st.env?.details?.runner, st.env?.details?.state], ['runner', 'ok', 'completed'], 'status');
    const re = call('result');
    t.eq([re.env?.details?.mode, re.env?.details?.runner], ['runner', 'ok'], 'result details');
    t.eq(re.env?.result_path, run.env?.result_path, 'result path');
    t.eq(call('result').status, 0, 'repeatable');
    const missing = t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(snap), 'status', '00000000-0000-4000-8000-000000000000']);
    t.eq(missing.env?.error?.code, 'CCP-JOB-001', 'unknown job');
  } },

  { name: 'bg-declared-worker-argv-has-no-task', async run(t) {
    t.install('ok');
    const { targetSnapshot } = await A(t);
    const secret = 'zq-secret-task-text';
    const snap = await targetSnapshot(target('ok', ['{task}']), 'r');
    t.ok(!JSON.stringify(snap).includes(secret), 'snapshot has no task');
    const ack = rescue(t, snap, ['--background'], secret);
    const id = ack.env?.job_id;
    t.ok(id, 'accepted', ack.stdout.slice(0, 200));
    t.ok(ack.env?.next_action?.includes('/ccp:role-status'), 'next action points at the role commands', ack.env?.next_action);
    // hold the stub so the worker is alive while its command line is read
    const held = t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(snap), 'rescue', '--background', '--', secret], { env: { ROLE_STUB_GATE: t.sb.gate } });
    const hid = held.env?.job_id;
    const running = await t.waitFor(() => { try { const m = t.readMeta(hid); return m.pid && t.isAlive(m.pid) ? m : null; } catch { return null; } }, 5000);
    t.ok(running, 'worker is running');
    const cmd = execFileSync('/bin/ps', ['-o', 'command=', '-p', String(running?.pid)], { encoding: 'utf8' });
    t.ok(cmd.includes('target.mjs') && cmd.includes('--snapshot') && cmd.includes('task-worker'), 'worker command line', cmd);
    t.ok(!cmd.includes(secret), 'task text is not on the worker command line', cmd);
    t.eq(t.readMeta(hid).prompt, secret, 'task is in meta.prompt');
    t.openGate();
    t.eq((await t.waitJob(hid))?.state, 'completed', 'job completed');
    t.eq((await t.waitJob(id))?.state, 'completed', 'first job completed');
    t.ok(t.taskCalls('ok').every((c) => c.argv[0] === secret), 'the CLI got the task through the template');
    const re = t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(snap), 'result', hid]);
    t.eq([re.env?.details?.mode, re.env?.details?.runner], ['runner', 'ok'], 'result of the background job');
  } },

  { name: 'bg-snapshot-ignores-config-changes', async run(t) {
    t.install('ok', 'codex');
    const { targetSnapshot } = await A(t);
    t.writeConfig('global', { roles: { r: { runner: 'ok' } } });
    const decl = await targetSnapshot(target('ok', ['{style}-{task}'], { style: 'vivid' }), 'r');
    const built = await targetSnapshot({ runner: 'codex', builtin: true, options: { model: 'm1' }, def: null }, 'r');
    const env = { ROLE_STUB_GATE: t.sb.gate };
    const a = t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(decl), 'rescue', '--background', '--', 'job-a'], { env });
    const b = t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(built), 'rescue', '--background', '--', 'job-b'], { env });
    // the config changes (broken, then removed) after both jobs were accepted
    t.writeConfig('global', '{ not json');
    t.removeConfig('global');
    t.writeConfig('project', { roles: { r: { runner: 'codex', model: 'm9' } } });
    t.openGate();
    t.eq((await t.waitJob(a.env?.job_id))?.state, 'completed', 'declared job completed');
    t.eq((await t.waitJob(b.env?.job_id))?.state, 'completed', 'built-in job completed');
    t.eq(t.taskCalls('ok')[0]?.argv, ['vivid-job-a'], 'declared job used the accepted variables');
    const argv = t.taskCalls('codex')[0]?.argv ?? [];
    t.ok(argv.includes('m1') && !argv.includes('m9'), 'built-in job used the accepted model', argv.join(' '));
    t.eq(t.readMeta(b.env?.job_id).params.model, 'm1', 'the model is stored in the job params');
    const src = readFileSync(t.pluginPath('scripts/role/target.mjs'), 'utf8');
    t.ok(!/loadRoleConfig|ccp\.json|config\.mjs/.test(src.replace(/^\s*\/\/.*$/gm, '')), 'target.mjs never loads the config');
  } },

  { name: 'snapshot-roundtrip', async run(t) {
    const { targetSnapshot, adapterForSnapshot, createDeclaredAdapter } = await A(t);
    const { assertAdapter } = await t.importPlugin('scripts/core/runtime.mjs');
    const builtin = await targetSnapshot({ runner: 'codex', builtin: true, options: { model: 'm1', timeout_ms: 9000, sandbox: 'read-only' }, def: null }, 'r');
    t.eq(builtin, { kind: 'builtin', runner: 'codex', model: 'm1', timeoutMs: 9000, flags: ['--model=m1', '--timeout-ms=9000', '--sandbox=read-only'] }, 'built-in snapshot shape');
    const declared = await targetSnapshot(target('ok', ['--s', '{style}', ['--m', '{model}'], '{task}'], { style: 'vivid', model: 'x1' }), 'r');
    t.eq(declared, { kind: 'declared', runner: 'ok', model: 'x1', timeoutMs: null, flags: ['--model=x1'], def: { bin: 'ok', args: ['--s', '{style}', ['--m', '{model}'], '{task}'] }, vars: { style: 'vivid' } }, 'declared snapshot shape');
    for (const snap of [builtin, declared]) {
      const back = JSON.parse(JSON.stringify(snap));
      t.eq(back, snap, `${snap.kind}: survives JSON`);
      const adapter = await adapterForSnapshot(back);
      t.eq(caught(() => assertAdapter(adapter)), null, `${snap.kind}: passes the core's assertAdapter`);
      t.eq(adapter.id, snap.runner, `${snap.kind}: adapter id`);
    }
    t.eq((await adapterForSnapshot(declared)).buildArgs({ prompt: 'T', model: 'x1', cwd: '/c', jobDir: '/j', timeoutMs: 1 }), ['--s', 'vivid', '--m', 'x1', 'T'], 'declared adapter fills the template');
    t.eq(caught(() => assertAdapter(createDeclaredAdapter('ok', null, null))), null, 'lookup-only adapter passes assertAdapter');
    const e = await targetSnapshot({ runner: 'codex', builtin: true, options: { temperature: 1 }, def: null }, 'r').catch((x) => x);
    t.eq(e?.code, 'CCP-ROLE-002', 'option errors surface when the snapshot is made');
  } },

  { name: 'builtin-resolution', async run(t) {
    const { isBuiltinRunner, loadBuiltinAdapter } = await A(t);
    t.eq([isBuiltinRunner('codex'), isBuiltinRunner('antigravity'), isBuiltinRunner('nope'), isBuiltinRunner('../codex'), isBuiltinRunner('Codex'), isBuiltinRunner('fanout')], [true, true, false, false, false, false], 'isBuiltinRunner');
    t.eq((await loadBuiltinAdapter('codex')).id, 'codex', 'loadBuiltinAdapter');
  } },

  { name: 'assert-template-filled', async run(t) {
    const { targetSnapshot, assertTemplateFilled } = await A(t);
    const mk = (args, options) => targetSnapshot(target('ok', args, options), 'r');
    const need = await mk(['--m', '{model}', '{task}']);
    const e = caught(() => assertTemplateFilled(need, ['--', 'task'], 'r'));
    t.eq(e?.code, 'CCP-ROLE-002', 'a required placeholder without a value');
    t.eq(e?.message, 'Role "r": runner "ok" needs a value for {model}', 'message');
    t.eq(e?.action, 'Set it on the role. {model} can also come from --model on the command line.', 'action');
    t.eq(caught(() => assertTemplateFilled(need, ['--model', 'x', '--', 'task'], 'r')), null, '--model on the command line fills it');
    t.eq(caught(() => assertTemplateFilled(need, ['--model=x', '--', 'task'], 'r')), null, '--model=x too');
    const withModel = await mk(['--m', '{model}'], { model: 'rm' });
    t.eq(caught(() => assertTemplateFilled(withModel, ['--', 't'], 'r')), null, 'the role model fills it');
    const optional = await mk([['--m', '{model}'], '{task}']);
    t.eq(caught(() => assertTemplateFilled(optional, ['--', 't'], 'r')), null, 'an optional group may stay empty');
    const twice = await mk(['{a}', '{b}', '{a}']);
    const two = caught(() => assertTemplateFilled(twice, [], 'r'));
    t.eq(two?.message, 'Role "r": runner "ok" needs a value for {a}, {b}', 'names are listed once, in order');
    t.eq(caught(() => assertTemplateFilled({ kind: 'builtin', runner: 'codex', model: null, timeoutMs: null, flags: [] }, [], 'r')), null, 'a built-in snapshot is not checked');
    const fan = { kind: 'fanout', flags: [], targets: [{ kind: 'builtin', runner: 'codex', model: null, timeoutMs: null, flags: [] }, need] };
    t.eq(caught(() => assertTemplateFilled(fan, ['--model', 'x'], 'r'))?.code, 'CCP-ROLE-002', 'each declared target is checked against no user arguments');
    // no CLI runs and nothing is thrown inside the core: the same snapshot given to the entry point still ends as an envelope
    t.install('ok');
    const r = rescue(t, need);
    t.ok(r.env && (r.env.summary || r.env.error), 'entry point answers with an envelope', r.stderr.slice(0, 200));
  } },
];

