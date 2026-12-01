#!/usr/bin/env node
/**
 * Role layer tests: runs the real companions against stub CLIs in an isolated
 * temp root (HOME, project and jobs directory all inside it).
 *
 * Scenarios live in tests/companion/role/scenarios-<name>.mjs, each exporting
 * `scenarios = [{ name, run }]`; the helpers a scenario can use are described
 * at the top of tests/companion/role/harness.mjs.
 *
 * Usage:  node tests/companion/role-test.mjs [--file <name>] [--only <scenario>]
 *   --file <name>      run only the scenarios of scenarios-<name>.mjs
 *   --only <scenario>  run only the scenario with this exact name, or the ones whose name starts with it when it ends in "-"
 * Exit:   0 when every scenario passed, 1 otherwise (including a scenario file that fails to load).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createTest } from './role/harness.mjs';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'role');
const args = process.argv.slice(2);
const opt = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
const fileFilter = opt('--file');
const onlyFilter = opt('--only');

let failed = 0;
let asserts = 0;
let ran = 0;
const t0 = Date.now();
const fail = (name, why) => { failed += 1; console.log(`FAIL ${name}\n       ${why}`); };

const selfcheck = {
  name: 'harness-selfcheck',
  async run(t) {
    t.install('codex');
    const r = t.runCompanion(['codex', 'rescue', '--', 'selfcheck task']);
    t.eq(r.status, 0, 'companion exit code');
    t.ok(r.env && !r.env.error && r.env.exit_code === 0 && r.env.summary.includes('codex stub response'), 'success envelope with the stub reply', r.stdout.slice(0, 200));
    const calls = t.taskCalls('codex');
    t.eq(calls.length, 1, 'codex stub ran once');
    t.ok(calls[0]?.argv.at(-1).startsWith('selfcheck task'), 'recorded argv ends with the task');
    t.eq(calls[0]?.session, 'role-test-session', 'session id reaches the stub');
    t.ok(calls[0]?.cwd.endsWith('project') || calls[0]?.cwd.includes('project'), 'recorded cwd');
    t.eq(t.calls('agy').length, 0, 'no call recorded for a stub that was never installed');

    t.writeConfig('global', { roles: { a: { runner: 'codex' } } });
    t.eq(JSON.parse(readFileSync(t.configPath('global'), 'utf8')).roles.a.runner, 'codex', 'global config written under the isolated HOME');
    t.ok(t.configPath('global').startsWith(t.sb.home), 'config path is inside the temp HOME');
    t.removeConfig('global');
    t.ok(!existsSync(t.configPath('global')), 'config removed');

    const bg = t.runCompanion(['codex', 'rescue', '--background', '--', 'background task']);
    const id = bg.env?.job_id;
    t.ok(id, 'background rescue returns a job id', bg.stdout.slice(0, 200));
    const meta = id && await t.waitJob(id);
    t.eq(meta?.state, 'completed', 'background job completed');
    const worker = t.taskCalls('codex').at(-1);
    t.ok(worker && t.taskCalls('codex').length === 2, 'background worker ran the stub');
    t.ok(await t.waitGone([worker.pid], 3000), 'finished stub process is gone');
  },
};

async function loadScenarios() {
  const list = [];
  if (!fileFilter) list.push(['harness', [selfcheck]]);
  const files = readdirSync(DIR).filter((f) => /^scenarios-.+\.mjs$/.test(f)).sort();
  const wanted = fileFilter ? [`scenarios-${fileFilter}.mjs`] : files;
  for (const f of wanted) {
    try {
      const mod = await import(pathToFileURL(join(DIR, f)).href);
      const bad = !Array.isArray(mod.scenarios) || mod.scenarios.some((s) => typeof s?.name !== 'string' || typeof s?.run !== 'function');
      if (bad) throw new Error('must export `scenarios`, an array of { name, run }');
      list.push([f, mod.scenarios]);
    } catch (e) {
      fail(f, `could not load: ${e?.message ?? e}`);
    }
  }
  return list;
}

const matches = (name) => !onlyFilter || name === onlyFilter || (onlyFilter.endsWith('-') && name.startsWith(onlyFilter));

for (const [, scenarios] of await loadScenarios()) {
  for (const s of scenarios.filter((x) => matches(x.name))) {
    const t = createTest(s.name);
    const s0 = Date.now();
    let thrown = null;
    try { await s.run(t); } catch (e) { thrown = e; }
    await t.cleanup();
    ran += 1;
    asserts += t.result.asserts;
    const ms = Date.now() - s0;
    if (thrown) fail(s.name, `threw: ${thrown?.stack ?? thrown}`);
    else if (t.result.asserts === 0) fail(s.name, 'no assertion was made');
    else if (t.result.failures.length) fail(s.name, t.result.failures.join('\n       '));
    else console.log(`PASS ${s.name} (${t.result.asserts} checks, ${ms} ms)`);
  }
}

if (ran === 0 && (fileFilter || onlyFilter)) fail('filter', `no scenario matched ${[fileFilter && `--file ${fileFilter}`, onlyFilter && `--only ${onlyFilter}`].filter(Boolean).join(' ')}`);
console.log(`\n${ran} scenarios, ${asserts} checks, ${failed} failed, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
