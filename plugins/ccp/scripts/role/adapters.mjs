// Role layer: argv templates, option splitting, synthetic adapters and snapshots.

import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pickString, parseArgsForAdapter } from '../core/args.mjs';
import { NAME_RE, RoleError } from './config.mjs';

export { RoleError };

const ADAPTERS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'adapters');

/** Keys a role cannot set (snake_case). `args` is unsupported; `job_dir` is a reserved template variable. */
export const BLOCKED_KEYS = ['task', 'job_id', 'background', 'fallback_claude', 'args', 'job_dir'];

/** Separates the short summary from the per-target detail in a multi-target result body. */
export const DETAIL_SEP = '\n\n--- per-target detail ---\n';

/** The aggregator process of a multi-target role. */
export const FANOUT_SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'fanout.mjs');

/**
 * @typedef {object} TargetSnapshot
 * @property {'builtin'|'declared'} kind
 * @property {string} runner                      built-in adapter id or declared runner name
 * @property {string|null} model                  label only; execution uses `flags`
 * @property {number|null} timeoutMs              the role's timeout_ms; used only for the multi-target child budget
 * @property {string[]} flags                     result of splitOptions; placed before the user's arguments on rescue
 * @property {{ bin: string, args: Array<string|string[]> }} [def]   declared only
 * @property {Record<string, string>} [vars]      declared only
 *
 * @typedef {{ kind: 'fanout', flags: [], targets: TargetSnapshot[] }} FanoutSnapshot   targets: 2 to 8
 * @typedef {TargetSnapshot | FanoutSnapshot} Snapshot
 */

/**
 * Fills a declared runner's argv template. A value is missing when undefined, null or ''.
 * A string item with a missing value becomes '' and its name goes to `missing`;
 * an array item (optional group) is dropped whole when any placeholder in it is missing, and its names are not reported.
 * @param {Array<string|string[]>} args
 * @param {Record<string, string|undefined>} vars
 * @returns {{ argv: string[], missing: string[] }}   missing: names without a value, de-duplicated, in order of appearance
 */
export function renderArgv(args, vars) {
  const missing = new Set();
  const fill = (item, lost) => item.replace(/\{(\w+)\}/g, (_, name) => {
    const v = Object.hasOwn(vars, name) ? vars[name] : undefined;
    if (v === undefined || v === null || v === '') { lost.add(name); return ''; }
    return String(v);
  });
  const argv = args.flatMap((item) => {
    if (!Array.isArray(item)) return [fill(item, missing)];
    const lost = new Set();
    const group = item.map((x) => fill(x, lost));
    return lost.size > 0 ? [] : group;
  });
  return { argv, missing: [...missing] };
}

const BLOCKED_ACTIONS = {
  task: 'Pass it on the command line instead.',
  job_id: 'Pass it on the command line instead.',
  background: 'Pass it on the command line instead.',
  fallback_claude: 'Fallback is decided by the main agent, not by a role.',
  args: 'Raw arguments are not supported in a role. Declare a runner under "runners" in the global config with the arguments in its "args" template.',
  job_dir: 'job_dir is filled in by the plugin.',
};
const TYPE_WORDS = { bool: 'a boolean', int: 'a non-negative integer', string: 'a non-empty string' };
const TYPE_OK = {
  bool: (v) => typeof v === 'boolean',
  int: (v) => Number.isInteger(v) && v >= 0,
  string: (v) => typeof v === 'string' && v.length > 0,
};
const SPLIT_DEFAULT_ACTION = 'Fix the role in ccp.json, then rerun.';
const snake = (flagName) => flagName.replaceAll('-', '_');

/**
 * Splits a role's options into command-line flags and template variables, checking each key.
 * @param {Record<string, unknown>} options      Target.options
 * @param {object} adapter                       an adapter that passes assertAdapter (built-in or synthetic)
 * @param {{ roleName: string, runner: string, varsAllowed: boolean }} ctx   varsAllowed: false for built-in (unknown key is an error), true for declared (unknown key is a template variable)
 * @returns {{ flags: string[], vars: Record<string, string> }}   flags are `--name` or `--name=value`
 * @throws {RoleError} CCP-ROLE-002
 */
export function splitOptions(options, adapter, { roleName, runner, varsAllowed }) {
  const reject = (message, action = SPLIT_DEFAULT_ACTION) => { throw new RoleError('CCP-ROLE-002', `Role "${roleName}": ${message}`, action); };
  const { flags: specs, rejectFlags, validateFlagValue } = adapter.supports;
  const flags = [];
  const vars = {};
  for (const [key, value] of Object.entries(options)) {
    if (!/^[a-z][a-z0-9_]*$/.test(key)) reject(`invalid key "${key}" (use snake_case)`);
    if (BLOCKED_KEYS.includes(key)) reject(`key "${key}" cannot be set in a role`, BLOCKED_ACTIONS[key]);
    const name = key.replaceAll('_', '-');
    const rf = rejectFlags.find((r) => r.flag === `--${name}`);
    if (rf) reject(rf.message, rf.action);
    const spec = Object.hasOwn(specs, name) ? specs[name] : null;
    if (!spec) {
      if (!varsAllowed) {
        const allowed = Object.keys(specs).filter((n) => !BLOCKED_KEYS.includes(snake(n)) && !rejectFlags.some((r) => r.flag === `--${n}`)).map(snake);
        reject(`runner "${runner}" does not support key "${key}"`, `Supported keys: ${allowed.join(', ')}.`);
      }
      if (!((typeof value === 'string' && value.length > 0) || (typeof value === 'number' && Number.isFinite(value)))) reject(`key "${key}" must be a string or a number`);
      vars[key] = String(value);
      continue;
    }
    if (!TYPE_OK[spec.type](value)) reject(`key "${key}" must be ${TYPE_WORDS[spec.type]}`);
    if (typeof value === 'string') {
      const violation = validateFlagValue(spec.key, value);
      if (violation) reject(violation.message, violation.action);
    }
    if (value === true) flags.push(`--${name}`);
    else if (value !== false) flags.push(`--${name}=${value}`);
  }
  return { flags, vars };
}

// Detail keys every synthetic adapter shares (declared runner, multi-target).
function commonExtra(subcommand, ctx) {
  const meta = ctx?.meta;
  switch (subcommand) {
    case 'rescue-failure': return { job_id: ctx?.jobId ?? null, exit_code: ctx?.exitCode ?? null, stderr_head: ctx?.stderrHead ?? '' };
    case 'rescue-background': return { pid: ctx?.pid ?? null };
    case 'status': return { job_id: ctx?.jobId ?? null, state: meta?.state ?? null, pid: meta?.pid ?? null, started_at: meta?.started_at ?? null, completed_at: meta?.completed_at ?? null, error: meta?.error ?? null };
    case 'job-lookup-fail': return { job_id: ctx?.jobId ?? null };
    case 'result-queued-or-running': return { job_id: ctx?.jobId ?? null, state: meta?.state ?? null };
    case 'result-incomplete': return { job_id: ctx?.jobId ?? null, state: meta?.state ?? null, error: meta?.error ?? null };
    case 'result-file-missing': return { job_id: ctx?.jobId ?? null, result_path: meta?.result_path ?? null };
    default: return {};
  }
}

/**
 * The parts of a synthetic adapter that do not depend on what it runs. The caller supplies what differs.
 * @param {string} id
 * @param {{ binFallback: string, unreachableCode: string, flags: object, rejectFlags?: object[], errors: object, mode: string, extraFor: Function,
 *           buildArgs: Function, parseResult: Function, tokensFrom: Function, summarize?: Function, classifyFailure: Function }} own
 *   unreachableCode: fills the codes the core never reaches (version and auth gates); it must be in `errors`
 */
function syntheticBase(id, own) {
  const callAs = (sub) => `Call it as /ccp:role-${sub} <job_id>.`;
  return {
    id,
    bin: { candidates: [], fallback: own.binFallback },
    version: { args: ['--version'], pattern: /(\d+\.\d+\.\d+)/, min: '0.0.0', notInstalledCode: own.unreachableCode, tooOldCode: own.unreachableCode },
    // detect is truthy, so rescue is never gated and no auth probe is spawned.
    auth: {
      probeArgs: ['--version'], successPattern: null, failureCode: own.unreachableCode, rescueGate: 'detect',
      detect: () => 'not_applicable', classifyProbeFailure: () => 'not_applicable',
    },
    supports: {
      subcommands: ['rescue', 'status', 'result', 'cancel', 'task-worker'],
      flags: own.flags,
      rejectFlags: own.rejectFlags ?? [],
      validateFlagValue: () => null,
      jobLookupCodes: { missing: 'CCP-JOB-001', corrupt: 'CCP-JOB-003' },
      resultIncompleteCode: (state) => (state === 'queued' || state === 'running' ? 'CCP-JOB-002' : 'CCP-JOB-004'),
    },
    knownViolations: [],
    argStyle: 'dash-dash',
    timeouts: { foreground: 600000, background: 600000, authProbe: 10000 },
    result: { fileName: 'result.md', pathStyle: 'absolute', logFileName: null, persistForeground: true },
    errors: own.errors,
    details: {
      allowKeys: [],
      sanitizeScope: { success: true, background: true, error: true },
      modeFor: () => own.mode,
      extraFor: own.extraFor,
    },
    messages: {
      nextAction: (kind, jobId) => (kind === 'background' ? `Use /ccp:role-status ${jobId} to check progress, then /ccp:role-result ${jobId} when ready.` : ''),
      missingArg: (sub) => {
        if (sub === 'rescue') return { message: 'rescue requires a task', action: 'Call it as `/ccp:role <role> <task>`.' };
        if (sub === 'cancel') return { message: 'cancel requires a job id', action: 'Call it as `role-companion.mjs cancel <job_id>`.' };
        return { message: `${sub} requires a job id`, action: callAs(sub) };
      },
      retryHint: () => null,
      statusSummary: (jobId, meta) => `job ${jobId} state=${meta.state}`,
      usage: (visible) => `Use one of: ${visible.join(' | ')}.`,
      fallbackSummary: '',
    },
    // `mcp` is not declared as a flag, so this is never reached.
    mcp: { listArgs: ['--version'], parseList: () => null, installCommand: () => ({ register: '', enable: '' }) },
    buildArgs: own.buildArgs,
    parseResult: own.parseResult,
    tokensFrom: own.tokensFrom,
    estimateTokens: (text) => Math.ceil((text || '').length * 0.25),
    summarize: own.summarize ?? ((body) => (typeof body === 'string' ? body.trim() : '')),
    classifyFailure: own.classifyFailure,
  };
}

const RUNNER_ERRORS = {
  'CCP-RUNNER-001': { message: 'The runner CLI exited with an error', action: 'Check details.stderr_head, or run the CLI by hand with the same arguments.', recovery: 'retry' },
  'CCP-RUNNER-002': { message: 'The runner CLI could not be started', action: 'Check the runner\'s "bin" in ~/.claude/ccp.json: it must be an absolute path or a command on PATH, and executable.', recovery: 'user_action_required' },
};

/**
 * Adapter for a declared runner. `def` and `vars` are null for lookups only (status, result, cancel).
 * id and details.mode value: 'runner'.
 * @param {string} name
 * @param {{ bin: string, args: Array<string|string[]> } | null} def
 * @param {Record<string, string> | null} vars
 * @returns {object}   passes assertAdapter
 */
export function createDeclaredAdapter(name, def, vars) {
  return syntheticBase(name, {
    binFallback: def ? def.bin : name,
    unreachableCode: 'CCP-RUNNER-002',
    flags: {
      background: { key: 'background', type: 'bool' },
      'timeout-ms': { key: 'timeoutMs', type: 'int' },
      model: { key: 'model', type: 'string' },
      cwd: { key: 'cwd', type: 'string' },
      task: { key: 'task', type: 'string' },
      'job-id': { key: 'jobId', type: 'string' },
    },
    errors: RUNNER_ERRORS,
    mode: 'runner',
    extraFor(subcommand, ctx) {
      const common = commonExtra(subcommand, ctx);
      switch (subcommand) {
        case 'rescue': return { runner: name, job_id: ctx?.jobId ?? null, duration_ms: ctx?.durationMs ?? null, model: ctx?.model || null };
        case 'result': return { runner: name, duration_ms: ctx?.meta?.duration_ms ?? null };
        case 'rescue-failure': case 'rescue-background': case 'status': return { runner: name, ...common };
        default: return common;
      }
    },
    // The reserved variables come last so a role key cannot shadow them. A missing required value was already refused at accept time.
    buildArgs: ({ prompt, model, cwd, jobDir, timeoutMs }) =>
      renderArgv(def.args, { ...vars, model: model || undefined, cwd, timeout_ms: String(timeoutMs), task: prompt, job_dir: jobDir }).argv,
    parseResult: ({ stdout }) => ({ body: stdout, tokens: { input: 0, output: 0, estimated: true }, meta: {} }),
    tokensFrom: (raw) => ({ input: raw?.input || 0, output: raw?.output || 0, estimated: true }),
    classifyFailure: ({ error }) => (error?.code === 'ENOENT' || error?.code === 'EACCES' ? 'CCP-RUNNER-002' : 'CCP-RUNNER-001'),
  });
}

const FANOUT_ERRORS = {
  'CCP-ROLE-004': { message: 'Every target of the multi-target role failed', action: 'See details.targets for each target\'s error code and recovery, then rerun the targets you need.', recovery: 'user_action_required' },
  'CCP-ROLE-005': { message: 'Could not read the multi-target result', action: 'Retry. If --timeout-ms is below 15000, raise it.', recovery: 'retry' },
};

const flat = (s) => String(s).replace(/\s+/g, ' ').trim();
const labelOf = (r) => (r.model ? `${r.runner}/${r.model}` : r.runner);

// One entry of details.targets. Every key is always present; job_id and result_path are null when the child had none (codex runs without a job).
function targetDetail(r) {
  const env = r.envelope;
  const ok = !!env && env.exit_code === 0 && !env.error;
  // A role never hands work back to Claude: that recovery value becomes a plain "ask the user".
  const recovery = env?.error?.recovery === 'fallback_claude' ? 'user_action_required' : (env?.error?.recovery ?? null);
  return {
    runner: r.runner,
    model: r.model ?? null,
    ok,
    error_code: ok ? null : (env?.error?.code ?? 'CCP-ROLE-005'),
    recovery: ok ? null : (env ? recovery : 'retry'),
    job_id: env?.details?.job_id ?? env?.error?.details?.job_id ?? null,
    result_path: env?.result_path ?? null,
  };
}

// The result summary: a head line, then one line per target, kept within 500 characters in all.
function summaryOf(results, targets) {
  const n = results.length;
  const k = targets.filter((t) => t.ok).length;
  const head = `fan-out ${n} targets: ${k} ok, ${n - k} failed`;
  const cap = Math.floor((500 - head.length - n) / n);
  const lines = results.map((r, i) => {
    const text = targets[i].ok ? flat(r.envelope.summary) : `${targets[i].error_code}: ${flat(r.envelope?.error?.message ?? r.error ?? 'no envelope')}`;
    const line = `[${labelOf(r)}] ${text}`;
    return line.length > cap ? `${line.slice(0, cap - 3)}...` : line;
  });
  return [head, ...lines].join('\n');
}

// The result file after the summary: each target's own summary or error in full.
function detailOf(results, targets) {
  return results.map((r, i) => {
    const t = targets[i];
    // The action of a hand-back-to-claude error says "retry in Claude", which the recovery shown in the header no longer says; keep the message only.
    const e = r.envelope?.error;
    const text = t.ok ? r.envelope.summary : (e ? (e.recovery === 'fallback_claude' ? e.message : `${e.message} ${e.action ?? ''}`.trim()) : r.error);
    return `## [${labelOf(r)}] ${t.ok ? 'ok' : `${t.error_code} (${t.recovery})`}\njob_id: ${t.job_id ?? '-'}\nresult_path: ${t.result_path ?? '-'}\n${text}`;
  }).join('\n\n');
}

function sumTokens(results, targets) {
  const oks = results.filter((_, i) => targets[i].ok);
  return {
    input: oks.reduce((a, r) => a + (r.envelope.tokens?.input || 0), 0),
    output: oks.reduce((a, r) => a + (r.envelope.tokens?.output || 0), 0),
    estimated: oks.some((r) => r.envelope.tokens?.estimated === true),
  };
}

function parseFanoutResult({ stdout }) {
  let data = null;
  try { data = JSON.parse(stdout); } catch { /* the bad() below reports it */ }
  const head = String(stdout ?? '').slice(0, 200);
  const bad = (details) => ({ body: '', tokens: { input: 0, output: 0 }, meta: {}, errorCode: 'CCP-ROLE-005', errorDetails: details });
  if (!data || typeof data !== 'object') return bad({ stdout_head: head });
  if (typeof data.error === 'string') return bad({ reason: data.error });
  if (!Array.isArray(data.results) || data.results.length === 0) return bad({ stdout_head: head });
  const targets = data.results.map(targetDetail);
  if (!targets.some((t) => t.ok)) return { body: '', tokens: { input: 0, output: 0 }, meta: {}, errorCode: 'CCP-ROLE-004', errorDetails: { targets } };
  return { body: summaryOf(data.results, targets) + DETAIL_SEP + detailOf(data.results, targets), tokens: sumTokens(data.results, targets), meta: { targets } };
}

/**
 * Adapter for a multi-target role. id 'fanout'. `targets` is null for lookups only.
 * @param {TargetSnapshot[] | null} targets
 * @returns {object}   passes assertAdapter
 */
export function createFanoutAdapter(targets) {
  return syntheticBase('fanout', {
    binFallback: process.execPath,
    unreachableCode: 'CCP-ROLE-005',
    flags: {
      background: { key: 'background', type: 'bool' },
      'timeout-ms': { key: 'timeoutMs', type: 'int' },
      cwd: { key: 'cwd', type: 'string' },
      task: { key: 'task', type: 'string' },
      'job-id': { key: 'jobId', type: 'string' },
      // Declared only so the rejectFlags entry below sees it and can say where a model goes.
      model: { key: 'model', type: 'string' },
    },
    rejectFlags: [{
      flag: '--model',
      message: '`--model` cannot be used with a multi-target role',
      action: 'A multi-target role takes its models from the config file: set "model" on each entry of "targets".',
    }],
    errors: FANOUT_ERRORS,
    mode: 'fanout',
    extraFor(subcommand, ctx) {
      switch (subcommand) {
        case 'rescue': return { job_id: ctx?.jobId ?? null, duration_ms: ctx?.durationMs ?? null, targets: ctx?.meta?.targets ?? [] };
        case 'result': return { duration_ms: ctx?.meta?.duration_ms ?? null, targets: ctx?.meta?.targets ?? [] };
        default: return commonExtra(subcommand, ctx);
      }
    },
    buildArgs: ({ prompt, jobDir, timeoutMs }) => [FANOUT_SCRIPT, JSON.stringify({ targets, task: prompt, timeoutMs, jobsDir: dirname(jobDir) })],
    parseResult: parseFanoutResult,
    tokensFrom: (raw) => ({ input: raw?.input || 0, output: raw?.output || 0, estimated: raw?.estimated === true }),
    summarize: (body) => { const i = body.indexOf(DETAIL_SEP); return i === -1 ? body : body.slice(0, i); },
    classifyFailure: () => 'CCP-ROLE-005',
  });
}

/** Whether adapters/<name>.mjs exists. Builds a path only when `name` passes NAME_RE. @returns {boolean} */
export function isBuiltinRunner(name) {
  return NAME_RE.test(name) && existsSync(join(ADAPTERS_DIR, `${name}.mjs`));
}

/** @returns {Promise<object>} the default export of adapters/<name>.mjs */
export async function loadBuiltinAdapter(name) {
  return (await import(pathToFileURL(join(ADAPTERS_DIR, `${name}.mjs`)).href)).default;
}

/**
 * Target to TargetSnapshot. The option check (splitOptions) happens here.
 * @param {import('./config.mjs').Target} target
 * @param {string} roleName
 * @returns {Promise<TargetSnapshot>}
 * @throws {RoleError} CCP-ROLE-002
 */
export async function targetSnapshot(target, roleName) {
  const { runner, options } = target;
  const label = {
    model: typeof options.model === 'string' ? options.model : null,
    timeoutMs: Number.isInteger(options.timeout_ms) ? options.timeout_ms : null,
  };
  if (target.builtin) {
    const adapter = await loadBuiltinAdapter(runner);
    const { flags } = splitOptions(options, adapter, { roleName, runner, varsAllowed: false });
    return { kind: 'builtin', runner, ...label, flags };
  }
  const { flags, vars } = splitOptions(options, createDeclaredAdapter(runner, null, null), { roleName, runner, varsAllowed: true });
  return { kind: 'declared', runner, ...label, flags, def: target.def, vars };
}

/** @param {Snapshot} snap @returns {Promise<object>} the adapter the snapshot describes */
export async function adapterForSnapshot(snap) {
  if (snap.kind === 'builtin') return loadBuiltinAdapter(snap.runner);
  if (snap.kind === 'declared') return createDeclaredAdapter(snap.runner, snap.def, snap.vars);
  return createFanoutAdapter(snap.targets);
}

/**
 * Checks at accept time that a declared runner's required placeholders get a value,
 * so a missing one fails as an envelope before any CLI runs. A built-in snapshot is not checked;
 * a fanout snapshot checks each declared target against no user arguments.
 * @param {Snapshot} snap
 * @param {string[]} userArgs        the user's arguments after `rescue <role>`
 * @param {string} roleName
 * @throws {RoleError} CCP-ROLE-002
 */
export function assertTemplateFilled(snap, userArgs, roleName) {
  if (snap.kind === 'fanout') {
    for (const t of snap.targets) assertTemplateFilled(t, [], roleName);
    return;
  }
  if (snap.kind !== 'declared') return;
  const parsed = parseArgsForAdapter(createDeclaredAdapter(snap.runner, snap.def, snap.vars), ['rescue', ...snap.flags, ...userArgs]);
  const model = pickString(parsed.flags, 'model', '');
  const { missing } = renderArgv(snap.def.args, { ...snap.vars, model: model || undefined, cwd: '.', timeout_ms: '0', task: '.', job_dir: '.' });
  if (missing.length === 0) return;
  throw new RoleError('CCP-ROLE-002',
    `Role "${roleName}": runner "${snap.runner}" needs a value for ${missing.map((k) => `{${k}}`).join(', ')}`,
    'Set it on the role. {model} can also come from --model on the command line.');
}
