// CCP original (no adapted material — this is not a codex-plugin-cc file).
// Claude Code CLI (`claude`) adapter: runs `claude -p` headless as a delegated
// runner. Pure declaration — nothing here spawns a process or writes a file.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

// Same sentence the other adapters append: it makes the model lead with a
// short summary, so core's sentence-boundary truncation rarely cuts mid-thought.
const OUTPUT_CONTRACT =
  '\n\n(Response format: open with a summary of at most 3 lines and 500 characters, then put the full detail below it.)';
// Values of `claude --permission-mode` (from `claude --help`, 2.1.332).
const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'];

const n = (v) => (Number.isFinite(v) ? v : 0);

function codeForStatus(status) {
  if (status === 404) return 'CCP-CLAUDE-003';
  if (status === 401 || status === 403) return 'CCP-CLAUDE-006';
  if (status === 429) return 'CCP-CLAUDE-007';
  return 'CCP-CLAUDE-001';
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function unreadable(stdout) {
  return { body: '', tokens: { input: 0, output: 0 }, meta: {}, errorCode: 'CCP-CLAUDE-002', errorDetails: { stdout_head: String(stdout ?? '').slice(0, 200) } };
}

const MISSING_ARG = {
  rescue: { message: 'rescue requires a task', action: 'Call it as `/ccp:role <role> <task>`.' },
  status: { message: 'status requires a job_id', action: 'Call it as /ccp:role-status <job_id>.' },
  result: { message: 'result requires a job_id', action: 'Call it as /ccp:role-result <job_id>.' },
  cancel: { message: 'cancel requires a job_id', action: 'Call it as `role-companion.mjs cancel <job_id>`.' },
};

export default {
  id: 'claude',
  bin: { envVar: 'CCP_CLAUDE_BIN', candidates: [join(homedir(), '.local', 'bin', 'claude')], fallback: 'claude' },
  version: {
    args: ['--version'],
    pattern: /^(\d+\.\d+\.\d+)/,
    // Behavior was confirmed on 2.1.332. The minimum stays lower so users who never use
    // claude as a runner are not told every session that their install is too old.
    min: '2.0.0',
    notInstalledCode: 'CCP-CLAUDE-004',
    tooOldCode: 'CCP-CLAUDE-005',
  },
  auth: {
    probeArgs: ['auth', 'status'],
    // Exit code alone decides (logged out exits 1). A pattern would copy the first
    // output line into the setup summary, and that line can carry the account e-mail.
    successPattern: null,
    failureCode: 'CCP-CLAUDE-006',
    rescueGate: 'detect',
    detect() {
      if (process.env.ANTHROPIC_API_KEY) return 'api_key';
      return existsSync(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')) ? 'config_dir' : null;
    },
    classifyProbeFailure({ status, error }) {
      return error || status === null ? 'spawn_failed' : 'not_logged_in';
    },
  },

  supports: {
    subcommands: ['setup', 'rescue', 'status', 'result', 'cancel', 'task-worker'],
    flags: {
      background: { key: 'background', type: 'bool' },
      cwd: { key: 'cwd', type: 'string' },
      model: { key: 'model', type: 'string' },
      // Carries a Claude Code permission mode (see validateFlagValue).
      sandbox: { key: 'sandbox', type: 'string' },
      'timeout-ms': { key: 'timeoutMs', type: 'int' },
      task: { key: 'task', type: 'string' },
      'job-id': { key: 'jobId', type: 'string' },
    },
    rejectFlags: [],
    validateFlagValue(flag, value) {
      if (flag !== 'sandbox' || PERMISSION_MODES.includes(value)) return null;
      return {
        code: 'CCP-INVALID-001',
        message: `\`--sandbox ${value}\` is not a Claude Code permission mode`,
        action: `Use one of: ${PERMISSION_MODES.join(', ')}.`,
      };
    },
    jobLookupCodes: { missing: 'CCP-JOB-001', corrupt: 'CCP-JOB-003' },
    resultIncompleteCode(state) {
      return state === 'queued' || state === 'running' ? 'CCP-JOB-002' : 'CCP-JOB-004';
    },
  },

  knownViolations: [],
  argStyle: 'dash-dash',
  timeouts: { foreground: 600000, background: 600000, authProbe: 10000 },
  result: { fileName: 'result.md', pathStyle: 'absolute', logFileName: null, persistForeground: true },

  errors: {
    'CCP-CLAUDE-001': { message: 'Claude CLI failed to run', action: 'Check details.stderr_head, then retry.', recovery: 'retry' },
    'CCP-CLAUDE-002': { message: 'Could not read the Claude CLI JSON output', action: 'Check details.stdout_head, then retry.', recovery: 'retry' },
    'CCP-CLAUDE-003': {
      message: 'The selected Claude model is not available',
      action: 'Pick another model (for example haiku, sonnet or opus) in the role or with --model.',
      recovery: 'user_action_required',
    },
    'CCP-CLAUDE-004': {
      message: 'Claude CLI (`claude`) is not installed',
      action: 'Install Claude Code, make sure `claude` is on PATH, then run `/ccp:claude-setup`.',
      recovery: 'user_action_required',
    },
    'CCP-CLAUDE-005': {
      message: 'Claude CLI is too old for this plugin (2.0.0 or later is required)',
      action: 'Update Claude Code, then run `/ccp:claude-setup`.',
      recovery: 'user_action_required',
    },
    'CCP-CLAUDE-006': {
      message: 'Claude authentication is missing or invalid',
      action: 'Run `claude auth login` (or set ANTHROPIC_API_KEY), then run `/ccp:claude-setup`.',
      recovery: 'user_action_required',
    },
    'CCP-CLAUDE-007': {
      message: 'The Claude usage limit has been reached',
      action: 'Wait for the limit to reset, or use a role with another runner.',
      recovery: 'user_action_required',
    },
  },

  details: {
    allowKeys: [],
    sanitizeScope: { success: true, background: true, error: true },
    modeFor() { return 'claude'; },
    extraFor(subcommand, ctx) {
      const meta = ctx?.meta;
      switch (subcommand) {
        case 'rescue':
          return { job_id: ctx?.jobId ?? null, duration_ms: ctx?.durationMs ?? null, model: ctx?.model || null, cost_usd: meta?.cost_usd ?? null };
        case 'result':
          return { duration_ms: meta?.duration_ms ?? null, model: meta?.params?.model || null, cost_usd: meta?.cost_usd ?? null };
        case 'rescue-failure':
          return { job_id: ctx?.jobId ?? null, exit_code: ctx?.exitCode ?? null, stderr_head: ctx?.stderrHead ?? '' };
        case 'rescue-background':
          return { pid: ctx?.pid ?? null };
        case 'status':
          return {
            job_id: ctx?.jobId ?? null,
            state: meta?.state ?? null,
            pid: meta?.pid ?? null,
            started_at: meta?.started_at ?? null,
            completed_at: meta?.completed_at ?? null,
            error: meta?.error ?? null,
          };
        case 'job-lookup-fail':
          return { job_id: ctx?.jobId ?? null };
        case 'result-queued-or-running':
          return { job_id: ctx?.jobId ?? null, state: meta?.state ?? null };
        case 'result-incomplete':
          return { job_id: ctx?.jobId ?? null, state: meta?.state ?? null, error: meta?.error ?? null };
        case 'result-file-missing':
          return { job_id: ctx?.jobId ?? null, result_path: meta?.result_path ?? null };
        case 'setup-version-too-old':
          return { claude_version: ctx?.version ?? null, required: ctx?.required ?? null };
        case 'setup-auth-fail':
        case 'rescue-auth-fail':
        case 'rescue-background-auth-fail':
          return { probe_reason: ctx?.reason ?? null };
        case 'setup-success':
          return { claude_version: ctx?.version ?? null };
        default:
          return {};
      }
    },
  },

  messages: {
    nextAction(kind, jobId) {
      return kind === 'background' ? `Use /ccp:role-status ${jobId} to check progress, then /ccp:role-result ${jobId} when ready.` : '';
    },
    retryHint() { return null; },
    missingArg(subcommand) {
      return MISSING_ARG[subcommand] || { message: `${subcommand} requires an argument`, action: 'Check the usage and try again.' };
    },
    statusSummary(jobId, meta) { return `job ${jobId} state=${meta.state}`; },
    usage(visibleSubcommands) { return `Use one of: ${visibleSubcommands.join(' | ')}.`; },
    fallbackSummary: '', // `--fallback-claude` is not declared, so this is never shown
  },

  // `--mcp` is not declared, so core never reaches the MCP pre-check for this adapter.
  mcp: {
    listArgs: ['mcp', 'list'],
    parseList() { return null; },
    installCommand() { return { register: '', enable: '' }; },
  },

  // `--safe-mode` keeps hooks and CLAUDE.md out of the child session and is never
  // dropped. The task goes after `--` so a task starting with "-" is not read as an option.
  // Without a value the mode is pinned to `manual`: leaving it out would let the child follow
  // the user's own default mode, which can write files and run shell commands unprompted.
  buildArgs({ prompt, model, sandbox }) {
    const permission = typeof sandbox === 'string' && sandbox.length > 0 ? sandbox : 'manual'; // bare --sandbox (true) is ignored
    return [
      '--safe-mode',
      ...(model ? ['--model', model] : []),
      '--permission-mode', permission,
      '-p', '--output-format', 'json', '--no-session-persistence',
      '--', prompt + OUTPUT_CONTRACT,
    ];
  },

  parseResult({ stdout }) {
    const data = parseJson(stdout);
    if (!data || typeof data !== 'object') return unreadable(stdout);
    if (data.is_error === true) {
      return {
        body: '', tokens: { input: 0, output: 0 }, meta: {}, errorCode: codeForStatus(data.api_error_status),
        errorDetails: { api_error_status: data.api_error_status ?? null, result_head: String(data.result ?? '').slice(0, 200) },
      };
    }
    if (data.is_error !== false || typeof data.result !== 'string') return unreadable(stdout);
    const u = data.usage ?? {};
    return {
      body: data.result,
      tokens: {
        input: n(u.input_tokens) + n(u.cache_creation_input_tokens) + n(u.cache_read_input_tokens),
        cached: n(u.cache_read_input_tokens),
        output: n(u.output_tokens),
        estimated: false,
      },
      meta: { cost_usd: Number.isFinite(data.total_cost_usd) ? data.total_cost_usd : null },
    };
  },

  tokensFrom(raw) {
    return { input: n(raw?.input), cached: n(raw?.cached), output: n(raw?.output), estimated: false };
  },

  estimateTokens(text) {
    return Math.ceil((typeof text === 'string' ? text : '').length * 0.25);
  },

  summarize(body) {
    return typeof body === 'string' ? body.trim() : '';
  },

  classifyFailure({ stdout, stderr, error }) {
    if (error?.code === 'ENOENT') return 'CCP-CLAUDE-004';
    const data = parseJson(stdout);
    if (data?.is_error === true) return codeForStatus(data.api_error_status);
    if (/unknown option|unrecognized option/i.test(stderr || '')) return 'CCP-CLAUDE-005';
    return 'CCP-CLAUDE-001';
  },
};
