// Multi-target roles: the fan-out adapter and the aggregator role/fanout.mjs.
// Each scenario builds a fan-out snapshot by hand and runs the real role/target.mjs, which runs the real
// core, aggregator and child target.mjs processes. Only the external CLIs are stubs.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const TARGET_KEYS = ['runner', 'model', 'ok', 'error_code', 'recovery', 'job_id', 'result_path'];

const decl = (name, extra = {}) => ({ kind: 'declared', runner: name, model: null, timeoutMs: null, flags: [], def: { bin: name, args: ['{task}'] }, vars: {}, ...extra });
const builtin = (runner, extra = {}) => ({ kind: 'builtin', runner, model: null, timeoutMs: null, flags: [], ...extra });
const fan = (...targets) => ({ kind: 'fanout', flags: [], targets });

const go = (t, snap, extra = [], opts) => t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(snap), 'rescue', ...extra, '--', 'the task'], opts);
const lookup = (t, snap, sub, id) => t.runScript('role/target.mjs', ['--snapshot', JSON.stringify(snap), sub, id]);
const jobsOf = (env) => env.details.targets.map((x) => x.job_id);
const metaDir = (t, jobsDir, id) => JSON.parse(readFileSync(join(jobsDir, id, 'meta.json'), 'utf8'));

/** Runs the pure parseResult of a fan-out adapter on a fake aggregator output. */
const parse = async (t, output) => (await t.importPlugin('scripts/role/adapters.mjs')).createFanoutAdapter(null).parseResult({ stdout: typeof output === 'string' ? output : JSON.stringify(output) });
const okEnv = (summary, extra = {}) => ({ summary, result_path: '/r/result.md', tokens: { input: 1, output: 2, estimated: false }, exit_code: 0, details: { job_id: 'j1' }, ...extra });
const failEnv = (code, recovery, message = 'boom', extra = {}) => ({ error: { code, message, action: 'do x', recovery }, exit_code: 1, details: { job_id: 'j2' }, ...extra });

export const scenarios = [
  { name: 'fanout-parallel', async run(t) {
    t.install('peer');
    // Each peer waits (up to 10 s) for the other's marker file: they only both succeed when they run at the same time.
    const r = go(t, fan(decl('peer'), decl('peer')));
    t.eq(r.status, 0, 'exit code');
    t.ok(r.env?.summary?.startsWith('fan-out 2 targets: 2 ok, 0 failed'), 'both peers succeeded', r.env?.summary);
    t.eq(t.taskCalls('peer').length, 2, 'each peer ran once');
  } },

  { name: 'fanout-all-ok', async run(t) {
    t.install('codex', 'agy', 'ok');
    const r = go(t, fan(builtin('codex', { model: 'm1', flags: ['--model=m1'] }), builtin('antigravity'), decl('ok')));
    t.eq(r.status, 0, 'exit code');
    t.eq(r.env?.exit_code, 0, 'envelope exit_code');
    t.eq(r.env?.summary?.split('\n')[0], 'fan-out 3 targets: 3 ok, 0 failed', 'head line');
    t.eq(r.env?.details?.mode, 'fanout', 'mode');
    const targets = r.env?.details?.targets ?? [];
    t.eq(targets.length, 3, 'three targets');
    for (const x of targets) t.eq(Object.keys(x), TARGET_KEYS, `${x.runner}: the seven keys, in order`);
    t.eq(targets.map((x) => x.runner), ['codex', 'antigravity', 'ok'], 'declaration order');
    t.eq(targets[0].model, 'm1', 'model label');
    t.eq([targets[0].job_id, targets[0].result_path], [null, null], 'codex has no job in the foreground: both null');
    t.ok(targets[2].job_id && targets[2].result_path, 'declared runner has job_id and result_path');
    t.ok(targets.every((x) => x.ok && x.error_code === null && x.recovery === null), 'all ok, no error fields');
    t.ok(r.env?.result_path?.startsWith(t.sb.jobs), 'parent result_path is in the jobs directory');
    t.eq(typeof r.env?.details?.job_id, 'string', 'parent job_id');
  } },

  { name: 'fanout-partial', async run(t) {
    t.install('ok', 'fail', 'codex');
    const r = go(t, fan(decl('ok'), decl('fail'), builtin('codex')));
    t.eq(r.status, 0, 'a partial failure exits 0');
    t.ok(r.env && !r.env.error, 'success envelope');
    const lines = r.env?.summary?.split('\n') ?? [];
    t.eq(lines[0], 'fan-out 3 targets: 2 ok, 1 failed', 'head line counts');
    t.eq(lines[2], '[fail] CCP-RUNNER-001: The runner CLI exited with an error', 'failed target line has its code');
    const bad = r.env?.details?.targets?.[1];
    t.eq([bad?.ok, bad?.error_code, bad?.recovery], [false, 'CCP-RUNNER-001', 'retry'], 'failed target code and recovery');
    t.eq(t.taskCalls('fail').length, 1, 'the failed target ran exactly once (no retry)');
    t.eq(t.taskCalls('ok').length, 1, 'the ok target ran once');
    t.eq(t.calls('claude').length, 0, 'claude was not called instead');
    t.ok(!JSON.stringify(r.env).includes('fallback_claude'), 'no hand-back-to-claude recovery');
  } },

  { name: 'fanout-all-fail', async run(t) {
    t.install('fail', 'codex');
    const r = go(t, fan(decl('fail'), builtin('codex')), [], { env: { ROLE_STUB_MODE_CODEX: 'fail' } });
    t.eq(r.status, 1, 'exit code');
    t.eq(r.env?.error?.code, 'CCP-ROLE-004', 'error code');
    t.eq(r.env?.error?.recovery, 'user_action_required', 'recovery');
    t.eq(r.env?.details?.mode, 'fanout', 'mode');
    const targets = r.env?.details?.targets ?? [];
    t.eq(targets.length, 2, 'both targets listed');
    t.ok(targets.every((x) => x.ok === false && Object.keys(x).join() === TARGET_KEYS.join()), 'all failed, seven keys');
    t.eq(targets[0].error_code, 'CCP-RUNNER-001', 'declared target code');
    t.ok(/^CCP-CODEX-\d+$/.test(targets[1].error_code), 'codex target has its own code', targets[1].error_code);
    t.eq(t.taskCalls('fail').length, 1, 'no retry');
    t.eq(t.taskCalls('codex').length, 1, 'no retry (codex)');
    t.eq(t.calls('claude').length, 0, 'claude was not called');
  } },

  { name: 'fanout-summary-cap', async run(t) {
    t.install('big');
    const r = go(t, fan(decl('big'), decl('big'), decl('big')));
    t.eq(r.status, 0, 'exit code');
    const summary = r.env?.summary ?? '';
    const lines = summary.split('\n');
    const head = lines[0];
    const cap = Math.floor((500 - head.length - 3) / 3);
    t.ok(summary.length <= 500, 'summary within 500 characters', String(summary.length));
    t.eq(lines.length, 4, 'head and three lines');
    t.ok(lines.slice(1).every((l) => l.length <= cap), `each target line within ${cap}`, JSON.stringify(lines.map((l) => l.length)));
    t.ok(lines.slice(1).every((l) => l.endsWith('...')), 'cut lines end with ...');
    t.ok(!('summary_truncated' in (r.env ?? {})), 'no summary_truncated: the cut is the adapter\'s own');
    // The body keeps each child's full summary, job id and result path.
    const body = readFileSync(r.env.result_path, 'utf8');
    const [shortPart, detail] = body.split('\n\n--- per-target detail ---\n');
    t.eq(shortPart, summary, 'the body starts with the summary');
    for (const x of r.env.details.targets) {
      const child = metaDir(t, t.sb.jobs, x.job_id);
      t.ok(detail?.includes(child.summary_3lines), `${x.job_id}: the child's summary in full`);
      t.ok(detail?.includes(`job_id: ${x.job_id}`) && detail.includes(`result_path: ${x.result_path}`), `${x.job_id}: job_id and result_path`);
    }
  } },

  { name: 'fanout-eight-targets', async run(t) {
    t.install('big');
    const r = go(t, fan(...Array.from({ length: 8 }, () => decl('big'))));
    t.eq(r.status, 0, 'exit code');
    const lines = (r.env?.summary ?? '').split('\n');
    const cap = Math.floor((500 - lines[0].length - 8) / 8);
    t.eq(lines[0], 'fan-out 8 targets: 8 ok, 0 failed', 'head line');
    t.eq(lines.length, 9, 'head and eight lines');
    t.ok((r.env?.summary ?? '').length <= 500, 'summary within 500 characters', String(r.env?.summary?.length));
    t.ok(lines.slice(1).every((l) => l.length === cap), `each target line is exactly ${cap} long`, JSON.stringify(lines.map((l) => l.length)));
    t.eq(r.env?.details?.targets?.length, 8, 'eight details');
    t.eq(new Set(jobsOf(r.env)).size, 8, 'eight distinct child jobs');
  } },

  { name: 'fanout-token-sum', async run(t) {
    t.install('claude', 'agy');
    const r = go(t, fan(builtin('claude', { model: 'm7', flags: ['--model=m7'] }), builtin('antigravity')), [], { env: { ANTHROPIC_API_KEY: 'k' } }); // one of the signals the claude gate accepts
    t.eq(r.status, 0, 'exit code');
    const kids = jobsOf(r.env ?? { details: { targets: [] } }).map((id) => metaDir(t, t.sb.jobs, id).token_usage);
    t.eq(kids.length, 2, 'both children have a job record');
    t.eq(r.env?.tokens?.input, kids[0].input + kids[1].input, 'input is the sum of the children');
    t.eq(r.env?.tokens?.output, kids[0].output + kids[1].output, 'output is the sum of the children');
    t.eq(r.env?.tokens?.estimated, kids.some((k) => k.estimated === true), 'estimated is true when any child is estimated');
    t.ok(!('total' in (r.env?.tokens ?? {})), 'no total');
    t.ok(r.env?.tokens?.input >= 7, 'the claude child counted (model m7 = 7 input tokens)', String(r.env?.tokens?.input));
  } },

  { name: 'fanout-child-budget', async run(t) {
    t.install('ok');
    const r = go(t, fan(decl('ok', { timeoutMs: 5000 }), decl('ok'), decl('ok', { timeoutMs: 90000 })), ['--timeout-ms', '40000']);
    t.eq(r.status, 0, 'exit code');
    const [a, b, c] = jobsOf(r.env ?? { details: { targets: [] } }).map((id) => metaDir(t, t.sb.jobs, id));
    t.eq(a?.params?.timeoutMs, 5000, 'the role\'s own time limit wins when it is shorter');
    t.eq(b?.params?.timeoutMs, 30000, 'otherwise the aggregate budget minus 10 s');
    t.eq(c?.params?.timeoutMs, 30000, 'a target limit above the aggregate budget minus 10 s is capped');
    t.eq(metaDir(t, t.sb.jobs, r.env.details.job_id).params.timeoutMs, 40000, 'the parent job has the aggregate budget');
  } },

  { name: 'fanout-budget-too-small', async run(t) {
    t.install('ok');
    const r = go(t, fan(decl('ok'), decl('ok')), ['--timeout-ms', '14000']);
    t.eq(r.status, 1, 'exit code');
    t.eq(r.env?.error?.code, 'CCP-ROLE-005', 'error code');
    t.eq(r.env?.error?.recovery, 'retry', 'recovery');
    t.ok(r.env?.details?.reason?.includes('14000') && r.env.details.reason.includes('15000'), 'reason names both numbers', r.env?.details?.reason);
    t.eq(t.calls('ok').length, 0, 'no child CLI ran');
  } },

  { name: 'fanout-foreground-timeout', async run(t) {
    t.install('ok', 'hang');
    // The child budget is 10 s below the aggregate one, so the child times out and reports before the core would kill the aggregator.
    const r = go(t, fan(decl('ok'), decl('hang')), ['--timeout-ms', '15000']);
    t.eq(r.status, 0, 'exit code');
    t.eq(r.env?.summary?.split('\n')[0], 'fan-out 2 targets: 1 ok, 1 failed', 'one target timed out, the other result is kept');
    t.eq(r.env?.details?.targets?.[1]?.error_code, 'CCP-TIMEOUT-001', 'the slow target reports its own timeout');
    t.ok(r.ms < 14000, 'finished before the aggregate budget', `${r.ms} ms`);
  } },

  { name: 'fanout-model-flag-rejected', async run(t) {
    t.install('ok');
    const r = go(t, fan(decl('ok'), decl('ok')), ['--model', 'm1']);
    t.eq(r.status, 1, 'exit code');
    t.eq(r.env?.error?.code, 'CCP-INVALID-001', 'the core rejects the flag');
    t.ok(/model/i.test(r.env?.error?.action ?? '') && /each (entry|target)/.test(r.env?.error?.action ?? '') && /targets/.test(r.env?.error?.action ?? ''), 'the action says the model goes on each target in the config', r.env?.error?.action);
    t.ok(!/not supported by/.test(r.env?.error?.message ?? ''), 'the message is not the generic unsupported-flag text', r.env?.error?.message);
    t.eq(t.calls('ok').length, 0, 'no child CLI ran');
  } },

  { name: 'fanout-jobs-dir', async run(t) {
    t.install('ok', 'codex');
    const jobs = join(t.sb.root, 'alt-jobs');
    const work = join(t.sb.root, 'work');
    mkdirSync(work);
    const r = go(t, fan(decl('ok'), builtin('codex')), ['--cwd', work], { env: { CCP_JOBS_DIR: jobs } });
    t.eq(r.status, 0, 'exit code');
    const child = r.env?.details?.targets?.[0]?.job_id;
    t.ok(child && metaDir(t, jobs, child).mode === 'ok', 'the child job record is in the parent\'s jobs directory');
    t.ok(r.env?.result_path?.startsWith(jobs), 'the parent result is there too');
    t.ok(t.calls().filter((c) => ['ok', 'codex'].includes(c.name)).every((c) => c.jobsDir === jobs), 'every child got the same jobs directory');
    t.ok(t.taskCalls().every((c) => c.cwd.endsWith('/work')), 'every child ran in --cwd', JSON.stringify(t.taskCalls().map((c) => c.cwd)));
  } },

  { name: 'fanout-jobs-dir-without-env', async run(t) {
    t.install('ok');
    const work = join(t.sb.root, 'work');
    mkdirSync(work);
    // No jobs-directory variable at all: the parent's directory comes from the project (cwd) and the children must land in the same one.
    const r = go(t, fan(decl('ok'), decl('ok')), ['--cwd', work], { env: { CCP_JOBS_DIR: undefined, CLAUDE_PROJECT_DIR: undefined } });
    t.eq(r.status, 0, 'exit code');
    const jobs = join(realpathSync(t.sb.project), '_workspace', '_jobs'); // the temp root sits behind a symlink on macOS
    t.ok(r.env?.result_path?.startsWith(jobs), 'the parent result is under the project jobs directory', r.env?.result_path);
    const kids = r.env?.details?.targets ?? [];
    t.eq(kids.length, 2, 'two children');
    t.ok(kids.every((x) => x.result_path?.startsWith(jobs)), 'every child job is in the parent jobs directory, not under --cwd', JSON.stringify(kids.map((x) => x.result_path)));
  } },

  { name: 'fanout-lookup-corrupt-record', async run(t) {
    t.install('ok');
    mkdirSync(join(t.sb.jobs, 'corrupt-job'), { recursive: true });
    writeFileSync(join(t.sb.jobs, 'corrupt-job', 'meta.json'), '{not json');
    for (const [label, snap] of [['fan-out', fan(decl('ok'), decl('ok'))], ['declared', decl('ok')]]) {
      for (const sub of ['status', 'result']) {
        t.eq(lookup(t, snap, sub, 'corrupt-job').env?.error?.code, 'CCP-JOB-003', `${label} ${sub}: an unreadable record`);
        t.eq(lookup(t, snap, sub, 'no-such-job').env?.error?.code, 'CCP-JOB-001', `${label} ${sub}: a missing record`);
      }
    }
  } },

  { name: 'fanout-unreadable-output', async run(t) {
    t.install('ok');
    for (const [label, source] of [['not JSON', "console.log('not json');"], ['non-zero exit', 'process.exit(3);']]) {
      const copy = join(t.sb.root, `plugin-${label.replace(/\W/g, '')}`);
      cpSync(t.pluginPath('.'), copy, { recursive: true });
      writeFileSync(join(copy, 'scripts', 'role', 'fanout.mjs'), source);
      const snap = JSON.stringify(fan(decl('ok'), decl('ok')));
      const p = spawnSync(process.execPath, [join(copy, 'scripts', 'role', 'target.mjs'), '--snapshot', snap, 'rescue', '--', 'x'], { env: t.childEnv(), encoding: 'utf8', cwd: t.sb.project });
      const env = JSON.parse(p.stdout.trim().split('\n').at(-1));
      t.eq(p.status, 1, `${label}: exit code`);
      t.eq(env.error?.code, 'CCP-ROLE-005', `${label}: error code`);
      t.eq(env.error?.recovery, 'retry', `${label}: recovery`);
      t.eq(env.details?.mode, 'fanout', `${label}: mode`);
    }
  } },

  { name: 'fanout-background-result', async run(t) {
    t.install('ok');
    const snap = fan(decl('ok'), decl('ok'));
    const fg = go(t, snap);
    const ack = go(t, snap, ['--background']);
    t.eq(ack.status, 0, 'accepted');
    const id = ack.env?.job_id;
    t.ok(id, 'job id in the acknowledgement');
    t.eq(ack.env?.details?.mode, 'fanout', 'ack mode');
    t.ok(await t.waitJob(id, 20000), 'the job finished');
    const status = lookup(t, snap, 'status', id);
    t.ok(status.env?.job_id === id || status.env?.summary?.includes(id), 'status answers for the same job id', status.stdout);
    const res = lookup(t, snap, 'result', id);
    t.eq(res.status, 0, 'result exit code');
    t.eq(res.env?.details?.mode, 'fanout', 'result mode');
    t.eq(res.env?.details?.targets?.length, 2, 'two targets in the result');
    t.eq(Object.keys(res.env ?? {}).sort(), Object.keys(fg.env ?? {}).sort(), 'same top-level keys as the foreground envelope');
    t.eq(Object.keys(res.env?.details ?? {}).sort(), Object.keys(fg.env?.details ?? {}).sort(), 'same details keys as the foreground envelope');
    t.eq(res.env?.summary, fg.env?.summary, 'same summary');
    t.eq(res.env?.details?.targets?.map((x) => x.runner), ['ok', 'ok'], 'targets are the ones accepted');
    t.eq(metaDir(t, t.sb.jobs, id).mode, 'fanout', 'job record mode');
  } },

  { name: 'fanout-cancel', async run(t) {
    t.install('hang');
    const snap = fan(decl('hang'), decl('hang'));
    const ack = go(t, snap, ['--background']);
    const id = ack.env?.job_id;
    t.ok(id, 'accepted');
    t.ok(await t.waitFor(() => t.calls('hang').length >= 2, 15000), 'both targets are running');
    const stubs = t.calls('hang');
    const pids = [t.readMeta(id).pid, ...stubs.map((c) => c.pid), ...stubs.map((c) => c.ppid)];
    t.ok(pids.every((p) => t.isAlive(p)), 'worker, children and stubs are alive before cancel');
    const c = lookup(t, snap, 'cancel', id);
    t.eq(c.env?.details?.state, 'cancelled', 'cancelled');
    t.eq(c.env?.details?.mode, 'fanout', 'cancel mode');
    t.ok(await t.waitGone(pids, 5000), 'worker, aggregator, children and stubs are gone within 5 s', pids.filter((p) => t.isAlive(p)).join());
  } },

  { name: 'fanout-adapter-surface', async run(t) {
    const { createFanoutAdapter, FANOUT_SCRIPT, DETAIL_SEP } = await t.importPlugin('scripts/role/adapters.mjs');
    const a = createFanoutAdapter([{ runner: 'x' }]);
    t.eq(a.id, 'fanout', 'id');
    t.eq(a.bin.fallback, process.execPath, 'runs under node');
    t.eq(Object.keys(a.supports.flags).sort(), ['background', 'cwd', 'job-id', 'model', 'task', 'timeout-ms'], 'flags: model is declared only to be rejected');
    t.eq(a.supports.rejectFlags.map((x) => x.flag), ['--model'], 'rejectFlags names --model');
    t.eq(Object.keys(a.errors).sort(), ['CCP-ROLE-004', 'CCP-ROLE-005'], 'catalog');
    t.eq([a.version.notInstalledCode, a.version.tooOldCode, a.auth.failureCode], ['CCP-ROLE-005', 'CCP-ROLE-005', 'CCP-ROLE-005'], 'unreachable code slots point into its own catalog');
    t.eq(a.classifyFailure(), 'CCP-ROLE-005', 'aggregator crash');
    t.eq(a.details.modeFor(), 'fanout', 'mode');
    t.eq(a.result.persistForeground, true, 'a foreground job record always exists');
    const argv = a.buildArgs({ prompt: 'p', jobDir: '/j/abc', timeoutMs: 20000 });
    t.eq(argv[0], FANOUT_SCRIPT, 'script');
    t.eq(JSON.parse(argv[1]), { targets: [{ runner: 'x' }], task: 'p', timeoutMs: 20000, jobsDir: '/j' }, 'spec');
    t.eq(a.tokensFrom({ input: 1, output: 2, total: 3, cached: 4 }), { input: 1, output: 2, estimated: false }, 'tokens: no total or cached');
    t.eq(a.tokensFrom({ input: 1, output: 2, estimated: true }).estimated, true, 'tokens: estimated kept');
    t.eq(a.summarize(`short${DETAIL_SEP}long`), 'short', 'summary is the part before the separator');
    t.eq(a.summarize('no separator'), 'no separator', 'summary without a separator');
    t.eq(a.details.extraFor('rescue', { jobId: 'j', durationMs: 5, meta: { targets: [1] } }), { job_id: 'j', duration_ms: 5, targets: [1] }, 'rescue details');
    t.eq(a.details.extraFor('result', { meta: {} }), { duration_ms: null, targets: [] }, 'result details without targets');
    t.eq(a.details.extraFor('status', { jobId: 'j', meta: { state: 'running' } }).state, 'running', 'status uses the shared details');
  } },

  { name: 'fanout-parse-result', async run(t) {
    const bad = async (output, label, key) => {
      const p = await parse(t, output);
      t.eq(p.errorCode, 'CCP-ROLE-005', `${label}: code`);
      t.ok(key in p.errorDetails, `${label}: details carry ${key}`, JSON.stringify(p.errorDetails));
    };
    await bad('not json', 'not JSON', 'stdout_head');
    await bad('[1]', 'array', 'stdout_head');
    await bad({ error: 'aggregate budget 1 ms is below the 15000 ms minimum' }, 'aggregator error', 'reason');
    await bad({ results: [] }, 'empty results', 'stdout_head');
    await bad({}, 'no results', 'stdout_head');

    const none = await parse(t, { results: [{ runner: 'a', model: null, envelope: failEnv('CCP-X-001', 'retry'), error: null }, { runner: 'b', model: 'm', envelope: null, error: 'child output unreadable (exit 1, signal null)' }] });
    t.eq(none.errorCode, 'CCP-ROLE-004', 'no ok target: all failed');
    t.eq(none.errorDetails.targets.map((x) => [x.error_code, x.recovery, x.job_id, x.result_path]), [['CCP-X-001', 'retry', 'j2', null], ['CCP-ROLE-005', 'retry', null, null]], 'failed details, no envelope = unreadable');

    const some = await parse(t, { results: [
      { runner: 'a', model: null, envelope: okEnv('fine\n  text', { tokens: { input: 5, output: 6, estimated: true } }), error: null },
      { runner: 'b', model: 'm', envelope: okEnv('also', { tokens: { input: 1, output: 1, estimated: false, total: 9 } }), error: null },
      { runner: 'c', model: null, envelope: failEnv('CCP-OAUTH-101', 'fallback_claude', 'login\nneeded'), error: null },
    ] });
    t.ok(!some.errorCode, 'one ok target is enough for success');
    t.eq(some.tokens, { input: 6, output: 7, estimated: true }, 'tokens of ok targets only, estimated is an OR, no total');
    t.eq(some.meta.targets[2].recovery, 'user_action_required', 'a hand-back-to-claude recovery is not passed on');
    t.eq(some.body.split('\n\n--- per-target detail ---\n')[0], ['fan-out 3 targets: 2 ok, 1 failed', '[a] fine text', '[b/m] also', '[c] CCP-OAUTH-101: login needed'].join('\n'), 'summary lines');
    t.ok(!JSON.stringify(some).includes('fallback_claude'), 'no fallback_claude anywhere');
    const withTokens = await parse(t, { results: [
      { runner: 'a', model: null, envelope: okEnv('fine', { tokens: { input: 5, output: 6, estimated: false } }), error: null },
      { runner: 'b', model: null, envelope: failEnv('CCP-X-001', 'retry', 'boom', { tokens: { input: 100, output: 100, estimated: true } }), error: null },
    ] });
    t.eq(withTokens.tokens, { input: 5, output: 6, estimated: false }, 'a failed target adds nothing, even if its envelope carries tokens');
    t.ok(some.body.includes('## [c] CCP-OAUTH-101 (user_action_required)\njob_id: j2\nresult_path: -\nlogin\nneeded'), 'failed target block: header, then the message only');
    t.ok(!some.body.includes('do x'), 'the hand-back action text is not copied under a user_action_required header');
    t.ok(some.body.includes('## [b/m] ok\njob_id: j1\nresult_path: /r/result.md\nalso'), 'ok target block');
  } },
];
