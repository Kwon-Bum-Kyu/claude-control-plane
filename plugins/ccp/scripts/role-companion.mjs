#!/usr/bin/env node
// CCP — public entry point of the role layer. The only place a role config file is read.
// Usage: node role-companion.mjs rescue <role> [flags] -- "<task>" | status|result|cancel <job_id>
// A role is resolved to "adapter + argv + entry options" and handed to the same core `run()` every companion uses.
// Lookups (status, result, cancel) never read a config file: the job record says which adapter owns the job.
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { run } from './core/runtime.mjs';
import { emitError } from './core/envelope.mjs';
import { mergeErrorCatalog } from './core/errors.mjs';
import { lookupJobMeta } from './core/jobs.mjs';
import { resolvePaths } from './core/paths.mjs';
import { NAME_RE, RoleError, loadRoleConfig, resolveRole } from './role/config.mjs';
import {
  assertTemplateFilled, adapterForSnapshot, createDeclaredAdapter, createFanoutAdapter,
  isBuiltinRunner, loadBuiltinAdapter, targetSnapshot,
} from './role/adapters.mjs';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const COMPANION = join(SCRIPT_DIR, 'companion.mjs');
const TARGET = join(SCRIPT_DIR, 'role', 'target.mjs');
const JOB_ID_RE = /^[A-Za-z0-9_-]+$/;
const USAGE = 'Usage: role-companion.mjs rescue <role> [flags] -- "<task>" | role-companion.mjs status|result|cancel <job_id>';

const ROLE_ERRORS = {
  'CCP-ROLE-001': {
    message: 'Could not read the role config file',
    action: 'Fix or remove the file, then rerun. The other config file is not used in its place.',
    recovery: 'user_action_required',
  },
  'CCP-ROLE-002': {
    message: 'The role definition is invalid',
    action: 'Fix the role in ccp.json, then rerun.',
    recovery: 'user_action_required',
  },
  'CCP-ROLE-003': {
    message: '"runners" is only read from the global config file',
    action: 'Move the runner declarations to ~/.claude/ccp.json. Project roles can use runners declared there.',
    recovery: 'user_action_required',
  },
};

const fail = (code, message, action, details) =>
  emitError(mergeErrorCatalog(ROLE_ERRORS), code, { message, action, details });

async function rescue(roleName, userArgs) {
  if (!roleName || roleName.startsWith('-')) {
    throw new RoleError('CCP-ROLE-002', 'rescue requires a role name before the task', 'Call it as `/ccp:role <role> <task>`.');
  }
  if (!NAME_RE.test(roleName)) {
    throw new RoleError('CCP-ROLE-002', `Invalid role name "${roleName}"`, 'Role and runner names use lowercase letters, digits, "-" and "_", starting with a letter.');
  }
  const config = loadRoleConfig({ homeDir: homedir(), projectRoot: resolvePaths().PROJECT_ROOT });
  const plan = resolveRole(config, roleName, { isBuiltin: isBuiltinRunner });
  const snap = plan.kind === 'fanout'
    ? { kind: 'fanout', flags: [], targets: await Promise.all(plan.targets.map((t) => targetSnapshot(t, roleName))) }
    : await targetSnapshot(plan.target, roleName);
  assertTemplateFilled(snap, userArgs, roleName);
  const adapter = await adapterForSnapshot(snap);
  const entryOpts = snap.kind === 'builtin'
    ? { entryScriptPath: COMPANION, workerArgsPrefix: [snap.runner] }
    : { entryScriptPath: TARGET, workerArgsPrefix: ['--snapshot', JSON.stringify(snap)] };
  run(adapter, ['rescue', ...snap.flags, ...userArgs], entryOpts);
}

// The job record names the adapter (`mode`): a built-in adapter file, the multi-target aggregator, or a declared runner.
async function adapterForJob(mode) {
  if (isBuiltinRunner(mode)) return loadBuiltinAdapter(mode);
  if (mode === 'fanout') return createFanoutAdapter(null);
  return createDeclaredAdapter(mode, null, null);
}

async function lookup(sub, jobId) {
  if (!jobId || !JOB_ID_RE.test(jobId)) {
    fail('CCP-INVALID-001', `${sub} requires a job_id`, `Call it as \`/ccp:role-${sub} <job_id>\`.`);
    return;
  }
  const { status, meta } = lookupJobMeta(resolvePaths().JOBS_DIR, jobId);
  if (status !== 'ok') {
    fail(status === 'corrupt' ? 'CCP-JOB-003' : 'CCP-JOB-001', undefined, undefined, { job_id: jobId });
    return;
  }
  // The job record is disk input: a mode that is not an adapter name means the record is damaged.
  const mode = String(meta.mode ?? '');
  if (!NAME_RE.test(mode)) {
    fail('CCP-JOB-003', undefined, undefined, { job_id: jobId });
    return;
  }
  // A lookup never starts a worker, so entryOpts is not used.
  run(await adapterForJob(mode), [sub, jobId], { entryScriptPath: COMPANION, workerArgsPrefix: [mode] });
}

async function main() {
  const [sub, ...rest] = process.argv.slice(2);
  try {
    if (sub === 'rescue') await rescue(rest[0], rest.slice(1));
    else if (sub === 'status' || sub === 'result' || sub === 'cancel') await lookup(sub, rest[0]);
    else fail('CCP-INVALID-001', `Unknown subcommand: ${sub || '(empty)'}`, USAGE);
  } catch (e) {
    if (!(e instanceof RoleError)) throw e;
    fail(e.code, e.message, e.action);
  }
}

main();
