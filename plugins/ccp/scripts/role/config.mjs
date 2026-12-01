// Role layer: config loading and role resolution.
// Config files are a system boundary: format errors become RoleError with the file path and key.
// Nothing here names a CLI or inspects a permission value.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.hasOwn(o, k);

/** User-input error of the role layer. Only role-companion.mjs catches it and turns it into an envelope. */
export class RoleError extends Error {
  /**
   * @param {'CCP-ROLE-001'|'CCP-ROLE-002'|'CCP-ROLE-003'} code
   * @param {string} message   goes to envelope error.message as is
   * @param {string} action    goes to envelope error.action as is
   */
  constructor(code, message, action) { super(message); this.code = code; this.action = action; }
}

/** Role names and runner names. */
export const NAME_RE = /^[a-z][a-z0-9_-]*$/;

/**
 * @typedef {object} RoleConfig
 * @property {Record<string, unknown>} roles     { ...global.roles, ...project.roles }, merged per role name (a project role replaces the whole global role)
 * @property {Record<string, 'global'|'project'>} sources   role name -> the file its definition came from. Has exactly the keys of `roles`
 * @property {Record<string, unknown>} runners   the global file's runners only; {} when absent
 * @property {{ global: string, project: string }} files   the two absolute paths searched (whether or not they exist)
 */

/**
 * Reads ~/.claude/ccp.json and <projectRoot>/.claude/ccp.json and merges them.
 * Role and runner contents are not checked here; resolveRole checks the role that was called.
 * @param {{ homeDir: string, projectRoot: string }} where
 * @returns {RoleConfig}
 * @throws {RoleError} CCP-ROLE-001 | CCP-ROLE-002 | CCP-ROLE-003
 */
export function loadRoleConfig({ homeDir, projectRoot }) {
  const files = { global: resolve(homeDir, '.claude', 'ccp.json'), project: resolve(projectRoot, '.claude', 'ccp.json') };
  const g = readConfigFile(files.global);
  // Run from the home directory both paths are one file: read it once, as the global file.
  const p = files.project === files.global ? {} : readConfigFile(files.project);
  if (has(p, 'runners')) {
    throw new RoleError('CCP-ROLE-003',
      `"runners" is only read from the global config file, but ${files.project} declares it`,
      `Move the runner declarations to ${files.global}. Project roles can use runners declared there.`);
  }
  checkTopLevel(g, files.global);
  checkTopLevel(p, files.project);
  const gr = g.roles ?? {};
  const pr = p.roles ?? {};
  const sources = {};
  for (const k of Object.keys(gr)) sources[k] = 'global';
  for (const k of Object.keys(pr)) sources[k] = 'project';
  return { roles: { ...gr, ...pr }, sources, runners: g.runners ?? {}, files };
}

const READ_ACTION = 'Fix or remove this file, then rerun. The other config file is not used in its place.';

function readConfigFile(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new RoleError('CCP-ROLE-001', `Could not read ${path}: ${err.code}`, READ_ACTION);
  }
  let v;
  try { v = JSON.parse(text); } catch (err) {
    // The parser message can quote the start of the file, and a config file may hold something secret by mistake: only the position is reported.
    const at = /at position \d+/.exec(err.message)?.[0];
    throw new RoleError('CCP-ROLE-001', `Could not read ${path}: invalid JSON${at ? ` (${at})` : ''}`, READ_ACTION);
  }
  if (!isObj(v)) throw new RoleError('CCP-ROLE-001', `Could not read ${path}: the top level is not a JSON object`, READ_ACTION);
  return v;
}

function checkTopLevel(obj, path) {
  for (const k of Object.keys(obj)) {
    if (k !== 'runners' && k !== 'roles') {
      throw new RoleError('CCP-ROLE-002', `${path}: unknown top-level key "${k}"`, 'Only "runners" and "roles" are allowed at the top level.');
    }
    if (!isObj(obj[k])) throw new RoleError('CCP-ROLE-002', `${path}: "${k}" must be an object`, `Fix "${k}" in ${path}, then rerun.`);
  }
}

/**
 * @typedef {object} Target
 * @property {string} runner                       runner name
 * @property {boolean} builtin                     whether adapters/<runner>.mjs exists
 * @property {Record<string, unknown>} options     the role (or target) keys except `runner`; values are checked by splitOptions
 * @property {{ bin: string, args: Array<string|string[]> } | null} def   declared-runner definition; null for a built-in runner
 *
 * @typedef {{ kind: 'single', target: Target } | { kind: 'fanout', targets: Target[] }} Plan
 */

/**
 * Turns one role into a plan. Decides from `config` alone: a role whose
 * `config.sources[roleName]` is 'project' is rejected with CCP-ROLE-002 when
 * it, or any of its targets, has a `sandbox` key (permission levels belong in
 * the global file). It never names a CLI or inspects a permission value.
 * @param {RoleConfig} config
 * @param {string} roleName                         already checked against NAME_RE by the caller
 * @param {{ isBuiltin: (name: string) => boolean }} deps
 * @returns {Plan}
 * @throws {RoleError} CCP-ROLE-002
 */
export function resolveRole(config, roleName, { isBuiltin }) {
  const { roles, sources, files } = config;
  if (!has(roles, roleName)) {
    throw new RoleError('CCP-ROLE-002', `Role "${roleName}" is not defined`,
      `Define it under "roles" in ${files.global} or ${files.project}. Defined roles: ${roleList(Object.keys(roles))}.`);
  }
  const role = roles[roleName];
  const file = files[sources[roleName]];
  const fail = (message, action = `Fix the role in ${file}, then rerun.`) => { throw new RoleError('CCP-ROLE-002', message, action); };
  if (!isObj(role)) fail(`Role "${roleName}" must be an object`);
  if (has(role, 'runner') === has(role, 'targets')) fail(`Role "${roleName}" needs exactly one of "runner" or "targets"`);

  const targetSpecs = has(role, 'targets') ? role.targets : null;
  if (sources[roleName] === 'project') {
    const where = [[role, ''], ...(Array.isArray(targetSpecs) ? targetSpecs.map((x, i) => [x, `target ${i + 1} of `]) : [])];
    for (const [spec, prefix] of where) {
      if (isObj(spec) && has(spec, 'sandbox')) {
        throw new RoleError('CCP-ROLE-002',
          `${files.project}: ${prefix}role "${roleName}" sets "sandbox"; project roles cannot set permission levels`,
          `Permission levels can only be set on roles in the global file (${files.global}). Remove "sandbox" from this role.`);
      }
    }
  }

  if (targetSpecs === null) return { kind: 'single', target: toTarget(role, roleName, config, isBuiltin, fail) };
  for (const k of Object.keys(role)) if (k !== 'targets') fail(`Role "${roleName}": a multi-target role takes only "targets" (found "${k}")`);
  if (!Array.isArray(targetSpecs) || targetSpecs.length < 2 || targetSpecs.length > 8) {
    fail(`Role "${roleName}": "targets" must list 2 to 8 targets (got ${Array.isArray(targetSpecs) ? targetSpecs.length : typeof targetSpecs})`);
  }
  const targets = targetSpecs.map((spec, i) => {
    if (!isObj(spec) || typeof spec.runner !== 'string') fail(`Role "${roleName}": target ${i + 1} must be an object with a "runner" string`);
    if (has(spec, 'targets')) fail(`Role "${roleName}": target ${i + 1} cannot contain "targets"`);
    return toTarget(spec, roleName, config, isBuiltin, fail);
  });
  return { kind: 'fanout', targets };
}

function toTarget(spec, roleName, { runners, files }, isBuiltin, fail) {
  const { runner, ...options } = spec;
  if (typeof runner !== 'string' || !NAME_RE.test(runner)) fail(`Role "${roleName}": invalid runner name ${JSON.stringify(runner)}`);
  const declared = has(runners, runner);
  const builtin = isBuiltin(runner);
  if (declared && (builtin || runner === 'fanout')) {
    fail(`Role "${roleName}": runner name "${runner}" is reserved; rename the declaration under "runners"`, `Rename it in ${files.global}.`);
  }
  if (builtin) return { runner, builtin: true, options, def: null };
  if (!declared) {
    fail(`Role "${roleName}": runner "${runner}" is neither built-in nor declared under "runners" in ${files.global}`,
      'Use a built-in runner (a file name under scripts/adapters/) or declare it in the global config file.');
  }
  const def = runners[runner];
  const okArg = (a) => typeof a === 'string' || (Array.isArray(a) && a.every((x) => typeof x === 'string'));
  if (!isObj(def) || Object.keys(def).some((k) => k !== 'bin' && k !== 'args') || typeof def.bin !== 'string' || def.bin === ''
      || !Array.isArray(def.args) || !def.args.every(okArg)) {
    fail(`Runner "${runner}": "bin" must be a non-empty string and "args" an array of strings or string arrays`, `Fix the runner in ${files.global}, then rerun.`);
  }
  return { runner, builtin: false, options, def: { bin: def.bin, args: def.args } };
}

// Names joined by ", ", cut to whole names within 200 characters and ended with ", …" when cut.
function roleList(names) {
  if (names.length === 0) return '(none)';
  const all = names.join(', ');
  if (all.length <= 200) return all;
  let out = '';
  for (const n of names) {
    const next = out ? `${out}, ${n}` : n;
    if (next.length > 200) break;
    out = next;
  }
  return `${out}, …`;
}
