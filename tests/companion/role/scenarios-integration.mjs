// Integration of the whole role layer: config file -> role-companion.mjs -> resolution -> adapter -> core -> stub CLI.
// No module is replaced by a fake; only the external CLIs are stubs. Run: node tests/companion/role-test.mjs --file integration
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const TARGET_KEYS = ['runner', 'model', 'ok', 'error_code', 'recovery', 'job_id', 'result_path'];
const KEY = { ANTHROPIC_API_KEY: 'k' }; // one of the signals the claude rescue gate accepts
const okRunner = { bin: 'ok', args: ['--m', '{model}', '--t', '{timeout_ms}', '{task}'] };
const failRunner = { bin: 'fail', args: ['{task}'] };

const argvOf = (t, cli) => t.taskCalls(cli).map((c) => c.argv);
// The per-call job directory is part of some argv; compare with it masked.
const masked = (t, argv) => argv?.map((a) => a.replaceAll(t.sb.jobs, '<jobs>').replace(/<jobs>\/[0-9a-f-]{36}/, '<jobs>/<job>'));
const duo = (extra = {}) => ({ runners: { ok: okRunner }, roles: { duo: { targets: [{ runner: 'codex', model: 'cx-old', timeout_ms: 20000 }, { runner: 'ok', model: 'ok-old', timeout_ms: 25000 }] }, ...extra } });
const pidCommand = (pid) => execFileSync('/bin/ps', ['-ww', '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
const runningMeta = (t, id) => t.waitFor(() => { try { const m = t.readMeta(id); return m.pid && t.isAlive(m.pid) ? m : null; } catch { return null; } }, 5000);
/** A codex stand-in whose login check fails, so the child ends with an authentication error. */
function noAuthCodex(t) {
  const file = join(t.sb.bin, 'codex-noauth');
  writeFileSync(file, '#!/bin/sh\ncase "$1" in --version) echo "codex-cli 0.130.0";; login) echo "Not logged in" >&2; exit 1;; *) exit 1;; esac\n');
  chmodSync(file, 0o755);
  return file;
}

// The legacy proof-of-concept scenarios and the role-test scenarios that now cover each of them.
const LEGACY_COVERAGE = {
  'fg-image': ['runner-job-dir'],
  'fg-image-quick': ['resolve-template-groups'],
  'fg-model-override': ['resolve-command-line-wins'],
  'bg-image': ['bg-declared-and-fanout-config-changed'],
  'entry-errors': ['config-none', 'resolve-template-missing', 'resolve-type-mismatch', 'config-runner-and-targets'],
  'entry-model-forms': ['resolve-model-forms'],
  'timeout-routing': ['resolve-timeout-routing'],
  'builtin-coding': ['resolve-builtin-matches-direct'],
  'builtin-model-override': ['resolve-command-line-wins'],
  'builtin-e2e': ['bg-single-job-id'],
};

export const scenarios = [
  { name: 'integration-builtin-runners-match-direct', async run(t) {
    t.install('codex', 'agy', 'claude');
    t.writeConfig('global', { roles: {
      cx: { runner: 'codex', model: 'm1', effort: 'high', sandbox: 'read-only' },
      ag: { runner: 'antigravity', model: 'am1', sandbox: true },
      cl: { runner: 'claude', model: 'haiku', sandbox: 'plan' },
    } });
    const pairs = [
      ['codex', 'cx', ['codex', 'rescue', '--model', 'm1', '--effort', 'high', '--sandbox', 'read-only']],
      ['agy', 'ag', ['antigravity', 'rescue', '--model', 'am1', '--sandbox']],
      ['claude', 'cl', ['claude', 'rescue', '--model', 'haiku', '--sandbox', 'plan']],
    ];
    for (const [stub, role, direct] of pairs) {
      const viaRole = t.runRole(['rescue', role, '--', `task ${role}`], { env: KEY });
      const viaDirect = t.runCompanion([...direct, '--', `task ${role}`], { env: KEY });
      t.eq([viaRole.status, viaDirect.status], [0, 0], `${role}: both exit 0`);
      const [a, b] = argvOf(t, stub).slice(-2);
      t.eq(masked(t, a), masked(t, b), `${role}: the stub got the same argv by role and by direct call`);
      t.eq(viaRole.env?.details?.mode, viaDirect.env?.details?.mode, `${role}: same envelope mode`);
      t.eq(argvOf(t, stub).length, 2, `${role}: one call each`);
    }
  } },

  { name: 'integration-claude-role-keys-rejected', async run(t) {
    t.install('claude');
    t.writeConfig('global', { roles: { safe: { runner: 'claude', safe_mode: false }, bogus: { runner: 'claude', sandbox: 'bogus' }, ok: { runner: 'claude' } } });
    for (const role of ['safe', 'bogus']) {
      const r = t.runRole(['rescue', role, '--', 'x'], { env: KEY });
      t.ok(r.status !== 0, `${role}: exit code is not 0`);
      t.eq(r.env?.error?.code, 'CCP-ROLE-002', `${role}: error code`);
    }
    t.ok((t.runRole(['rescue', 'safe', '--', 'x'], { env: KEY }).env?.error?.message ?? '').includes('safe_mode'), 'the message names the key');
    t.eq(t.calls('claude').length, 0, 'the CLI never ran (not even a probe)');
    t.eq(t.runRole(['rescue', 'ok', '--', 'x'], { env: KEY }).status, 0, 'a valid claude role still runs');
    t.eq(argvOf(t, 'claude')[0]?.[0], '--safe-mode', '--safe-mode stays fixed');
  } },

  { name: 'integration-config-error-runs-nothing', async run(t) {
    t.install('codex', 'agy', 'claude', 'ok');
    const roles = { solo: { runner: 'codex' }, duo: { targets: [{ runner: 'codex' }, { runner: 'ok' }] } };
    for (const [label, cfg] of [['broken json', '{ not json'], ['a top-level array', '[1]']]) {
      t.writeConfig('global', cfg);
      for (const role of ['solo', 'duo']) {
        for (const extra of [[], ['--background']]) {
          const r = t.runRole(['rescue', role, ...extra, '--', 'x']);
          t.ok(r.status !== 0 && r.env?.error?.code === 'CCP-ROLE-001', `${label}, ${role}${extra[0] ? ' in the background' : ''}: CCP-ROLE-001`, r.stdout.slice(0, 200));
        }
      }
    }
    t.writeConfig('global', { runners: { ok: { bin: 'ok', args: ['{style}', '{task}'] } }, roles: { ...roles, tpl: { runner: 'ok' } } });
    t.eq(t.runRole(['rescue', 'tpl', '--', 'x']).env?.error?.code, 'CCP-ROLE-002', 'an unfilled template variable');
    t.eq(t.calls().length, 0, 'no CLI ran for any of the configuration errors');
    t.eq(readdirSync(t.sb.jobs).length, 0, 'no job was created either');
  } },

  { name: 'integration-project-override-argv', async run(t) {
    t.install('codex');
    t.writeConfig('global', { roles: { review: { runner: 'codex', sandbox: 'workspace-write', model: 'g1' } } });
    t.writeConfig('project', { roles: { review: { runner: 'codex', model: 'p1' } } });
    t.eq(t.runRole(['rescue', 'review', '--', 'x']).status, 0, 'the project override runs');
    const argv = argvOf(t, 'codex')[0] ?? [];
    t.ok(argv.includes('p1') && !argv.includes('g1'), 'the project model is used and the replaced role is gone as a whole', argv.join(' '));
    t.ok(!argv.includes('workspace-write'), 'the global permission value is not in the argv', argv.join(' '));
    t.writeConfig('project', { roles: { review: { runner: 'codex', sandbox: 'danger-full-access' } } });
    const r = t.runRole(['rescue', 'review', '--', 'x']);
    t.eq(r.env?.error?.code, 'CCP-ROLE-002', 'a project role with sandbox is refused');
    t.eq(argvOf(t, 'codex').length, 1, 'the refused call ran no CLI');
  } },

  { name: 'integration-fanout-foreground', async run(t) {
    t.install('codex', 'ok');
    t.writeConfig('global', duo());
    const r = t.runRole(['rescue', 'duo', '--', 'the task']);
    t.eq(r.status, 0, 'exit code');
    t.eq(r.env?.details?.mode, 'fanout', 'mode');
    t.eq(r.env?.summary?.split('\n')[0], 'fan-out 2 targets: 2 ok, 0 failed', 'head line');
    const targets = r.env?.details?.targets ?? [];
    for (const x of targets) t.eq(Object.keys(x), TARGET_KEYS, `${x.runner}: the seven keys, in order`);
    t.eq(targets.map((x) => [x.runner, x.model, x.ok]), [['codex', 'cx-old', true], ['ok', 'ok-old', true]], 'a built-in and a declared target, in order');
    const codexArgv = argvOf(t, 'codex')[0] ?? [];
    t.ok(codexArgv.includes('cx-old'), 'the built-in target got its own model', codexArgv.join(' '));
    t.eq(argvOf(t, 'ok')[0]?.slice(0, 4), ['--m', 'ok-old', '--t', '25000'], 'the declared target got its own model and time limit (shorter than the aggregate)');
    t.eq(argvOf(t, 'ok')[0]?.[4], 'the task', 'the task reached the declared target');
    t.ok(r.env?.result_path && existsSync(r.env.result_path), 'the parent result file exists');
  } },

  { name: 'integration-fanout-background', async run(t) {
    t.install('codex', 'ok');
    t.writeConfig('global', duo());
    const fg = t.runRole(['rescue', 'duo', '--', 'the task']);
    const ack = t.runRole(['rescue', 'duo', '--background', '--', 'the task']);
    const id = ack.env?.job_id;
    t.eq(ack.status, 0, 'accepted');
    t.ok(id, 'one job id');
    t.eq(ack.env?.details?.mode, 'fanout', 'ack mode');
    t.eq(ack.env?.next_action, `Use /ccp:role-status ${id} to check progress, then /ccp:role-result ${id} when ready.`, 'the acknowledgement points at the role commands');
    t.removeConfig('global');
    t.ok(await t.waitJob(id, 30000), 'the job finished');
    t.eq(t.readMeta(id).mode, 'fanout', 'the job record names the aggregator');
    t.eq(t.runRole(['status', id]).env?.details?.mode, 'fanout', 'status works without a config file');
    const res = t.runRole(['result', id]);
    t.eq(res.status, 0, 'result exit code');
    t.eq(res.env?.summary, fg.env?.summary, 'same summary as the foreground run');
    t.eq(Object.keys(res.env?.details ?? {}).sort(), Object.keys(fg.env?.details ?? {}).sort(), 'same details keys as the foreground run');
    t.eq(res.env?.details?.targets?.map((x) => x.runner), ['codex', 'ok'], 'the targets accepted');
  } },

  // A target whose failure would, on its own, be handed back to Claude must read as "ask the user" in the parent's result file.
  { name: 'integration-fanout-failure-body', async run(t) {
    t.install('ok');
    t.writeConfig('global', { runners: { ok: okRunner }, roles: { duo: { targets: [{ runner: 'codex' }, { runner: 'ok', model: 'm' }] } } });
    const r = t.runRole(['rescue', 'duo', '--', 'x'], { env: { CCP_CODEX_BIN: noAuthCodex(t) } });
    t.eq(r.status, 0, 'a partial failure exits 0');
    const bad = r.env?.details?.targets?.[0];
    t.eq([bad?.ok, bad?.error_code, bad?.recovery], [false, 'CCP-OAUTH-101', 'user_action_required'], 'the target keeps its code; the recovery asks the user');
    const body = readFileSync(r.env.result_path, 'utf8');
    const block = body.match(/^## \[codex\][\s\S]*?(?=\n\n## |$)/m)?.[0] ?? '';
    t.ok(block.includes('(user_action_required)'), 'the block header carries the user recovery', block);
    t.ok(!/Claude|fallback/i.test(block), 'nothing under that header tells the user to redo the work in Claude', block);
    t.ok(body.includes('[ok/m]') && !/Claude|fallback/i.test(body), 'the whole result file never sends the work to Claude');
  } },

  { name: 'integration-fanout-model-flag', async run(t) {
    t.install('codex', 'ok');
    t.writeConfig('global', duo());
    const r = t.runRole(['rescue', 'duo', '--model', 'zz', '--', 'x']);
    t.ok(r.status !== 0, 'exit code is not 0');
    t.eq(r.env?.error?.code, 'CCP-INVALID-001', 'error code');
    t.ok(/model/.test(r.env?.error?.action ?? '') && /each entry of "targets"/.test(r.env?.error?.action ?? ''), 'the action says each target carries its own model', r.env?.error?.action);
    t.eq(t.calls().length, 0, 'no CLI ran');
  } },

  { name: 'bg-declared-and-fanout-config-changed', async run(t) {
    t.install('codex', 'ok');
    t.writeConfig('global', { runners: { ok: okRunner }, roles: { ...duo().roles, one: { runner: 'ok', model: 'one-old', timeout_ms: 30000 } } });
    const env = { ROLE_STUB_GATE: t.sb.gate };
    const one = t.runRole(['rescue', 'one', '--background', '--', 'job-one'], { env }).env?.job_id;
    const two = t.runRole(['rescue', 'duo', '--background', '--', 'job-two'], { env }).env?.job_id;
    t.ok(one && two, 'both accepted');
    // after acceptance: the declared runner is redefined, then the file is removed, then a project file takes the role names
    t.writeConfig('global', { runners: { ok: { bin: 'ok', args: ['CHANGED', '{task}'] } }, roles: { one: { runner: 'ok', model: 'one-new' }, duo: { runner: 'ok' } } });
    t.removeConfig('global');
    t.writeConfig('project', { roles: { one: { runner: 'codex', model: 'p-new' }, duo: { runner: 'codex', model: 'p-new' } } });
    t.openGate();
    t.ok(await t.waitJob(one) && await t.waitJob(two, 30000), 'both jobs finished');
    t.eq([t.readMeta(one).state, t.readMeta(two).state], ['completed', 'completed'], 'both completed');
    const okCalls = argvOf(t, 'ok');
    t.ok(okCalls.some((a) => a.join(' ') === '--m one-old --t 30000 job-one'), 'the single job used its accepted definition', JSON.stringify(okCalls));
    t.ok(okCalls.some((a) => a.join(' ') === '--m ok-old --t 25000 job-two'), 'the multi-target job used its accepted declared target', JSON.stringify(okCalls));
    t.ok(argvOf(t, 'codex').some((a) => a.includes('cx-old')), 'the multi-target job used its accepted built-in target', JSON.stringify(argvOf(t, 'codex')));
    t.ok(![...okCalls, ...argvOf(t, 'codex')].flat().some((a) => /CHANGED|new|p-new/.test(a)), 'no later definition reached any CLI');
  } },

  { name: 'bg-fanout-worker-argv-has-no-task', async run(t) {
    t.install('ok');
    t.writeConfig('global', { runners: { ok: okRunner }, roles: { duo: { targets: [{ runner: 'ok', model: 'a' }, { runner: 'ok', model: 'b' }] } } });
    const secret = 'zq-secret-task-text';
    const id = t.runRole(['rescue', 'duo', '--background', '--', secret], { env: { ROLE_STUB_GATE: t.sb.gate } }).env?.job_id;
    t.ok(id, 'accepted');
    const meta = await runningMeta(t, id);
    t.ok(meta, 'the worker is running');
    const cmd = pidCommand(meta?.pid);
    t.ok(cmd.includes('task-worker') && cmd.includes('--snapshot'), 'worker command line', cmd);
    t.ok(!cmd.includes(secret), 'the task text is not on the worker command line', cmd);
    t.eq(meta?.prompt, secret, 'the task is in the job record');
    t.openGate();
    t.eq((await t.waitJob(id, 30000))?.state, 'completed', 'completed');
  } },

  // Every flag a role can set must be one the job record may keep: outside the fixed set, the adapter must refuse path-like and plain probe values.
  { name: 'bg-role-flags-are-persisted', async run(t) {
    const { BLOCKED_KEYS } = await t.importPlugin('scripts/role/adapters.mjs');
    const FIXED = new Set(['model', 'effort', 'sandbox', 'max-tokens', 'timeout-ms', 'cwd', 'mcp']);
    for (const name of ['codex', 'antigravity', 'claude']) {
      const { supports } = (await t.importPlugin(`scripts/adapters/${name}.mjs`)).default;
      const allowed = Object.entries(supports.flags)
        .filter(([flag]) => !BLOCKED_KEYS.includes(flag.replaceAll('-', '_')) && !supports.rejectFlags.some((r) => r.flag === `--${flag}`));
      t.ok(allowed.length > 0, `${name}: some flags are allowed`);
      for (const [flag, spec] of allowed.filter(([flag]) => !FIXED.has(flag))) {
        for (const probe of ['x', '/x']) t.ok(supports.validateFlagValue(spec.key, probe), `${name}: --${flag} is outside the fixed set, so probe "${probe}" must be refused`);
      }
    }
  } },

  { name: 'no-silent-fallback', async run(t) {
    t.install('codex', 'agy', 'fail', 'claude');
    t.writeConfig('global', { runners: { fail: failRunner }, roles: {
      cx: { runner: 'codex' }, ag: { runner: 'antigravity' }, dc: { runner: 'fail' }, cl: { runner: 'claude' },
      fo: { targets: [{ runner: 'fail' }, { runner: 'codex' }] },
      risky: { runner: 'codex', fallback_claude: true },
    } });
    const env = { ROLE_STUB_MODE_CODEX: 'fail', ROLE_STUB_MODE_AGY: 'badmodel', ...KEY };
    let ran = 0;
    for (const [role, stub] of [['cx', 'codex'], ['ag', 'agy'], ['dc', 'fail']]) {
      const r = t.runRole(['rescue', role, '--', 'x'], { env });
      t.ok(r.status !== 0 && r.env?.error, `${role}: the failure is reported as a failure`, r.stdout.slice(0, 200));
      t.eq(argvOf(t, stub).length, 1, `${role}: its CLI ran exactly once`);
      t.ok(r.env?.error?.recovery !== 'fallback_claude', `${role}: the recovery does not hand the work to Claude`);
      ran += 1;
    }
    const fo = t.runRole(['rescue', 'fo', '--', 'x'], { env });
    t.eq(fo.env?.error?.code, 'CCP-ROLE-004', 'multi-target: every target failed');
    t.eq(argvOf(t, 'fail').length, 2, 'multi-target: the declared target ran once more, not retried');
    t.eq(argvOf(t, 'codex').length, 2, 'multi-target: the codex target ran once more, not retried');
    t.eq(t.taskCalls('claude').length, 0, 'claude was never called in place of a failed runner');
    const cl = t.runRole(['rescue', 'cl', '--', 'x'], { env: { ...env, ROLE_STUB_MODE_CLAUDE: 'e500-exit1' } });
    t.ok(cl.status !== 0 && cl.env?.error, 'a failing claude role is a failure too');
    t.eq(t.taskCalls('claude').length, 1, 'the claude role ran claude exactly once');
    // The message about the blocked key names it, so the harness's text check is off for this one.
    const key = t.runRole(['rescue', 'risky', '--', 'x'], { check: false });
    t.eq(key.env?.error?.code, 'CCP-ROLE-002', 'the fallback key is refused in a role');
    t.eq(t.taskCalls('codex').length, 2, 'the refused role ran nothing');
    t.eq(ran, 3, 'three single-target failures were checked');
  } },

  { name: 'legacy-scenario-coverage', async run(t) {
    const names = new Set();
    for (const f of readdirSync(HERE).filter((x) => /^scenarios-.+\.mjs$/.test(x) && !/-(docs|integration)\.mjs$/.test(x))) {
      for (const s of (await import(pathToFileURL(join(HERE, f)).href)).scenarios) names.add(s.name);
    }
    for (const s of scenarios) names.add(s.name);
    t.eq(Object.keys(LEGACY_COVERAGE).length, 10, 'ten legacy scenarios are tracked');
    for (const [legacy, covers] of Object.entries(LEGACY_COVERAGE)) {
      for (const name of covers) t.ok(names.has(name), `${legacy}: covered by ${name}`);
    }
  } },
];
