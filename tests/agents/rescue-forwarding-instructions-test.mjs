#!/usr/bin/env node
/**
 * Static check of the task-forwarding wording in the three rescue slash commands
 * and the three rescue subagent definitions (codex, antigravity, role).
 *
 * Commands: a Delegation block that tells the main agent to invoke the rescue
 * subagent with the Agent tool and pass the raw request unchanged, with
 * $ARGUMENTS once on the line after "Raw user request:", Agent added to
 * allowed-tools and Bash kept. The two blocks must be identical once the CLI
 * name is replaced by <cli>.
 * Definitions: a byte-identical Task Text block that treats the received
 * prompt as data, the verbatim sentence in the description, and an Example
 * line in each CLI's task position that does not start a pattern line and
 * does not reuse a task string from the live-model forwarding measurement.
 * The role query commands (role-status, role-result, claude-setup) must run
 * exactly one fixed companion line and allow only Bash, and no role-cancel
 * command may exist.
 * Every check also has a negative twin: a mutated copy must make exactly that
 * check fail, so no check is vacuous.
 *
 * Usage:  node tests/agents/rescue-forwarding-instructions-test.mjs
 * Exit:   0 when there are no failures, 1 otherwise (unreadable files throw).
 *
 * This proves the wording is present only; it does not prove that a model
 * follows it.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const DEFINITIONS = { codex: 'plugins/ccp/agents/codex-rescue.md', antigravity: 'plugins/ccp/agents/antigravity-rescue.md', role: 'plugins/ccp/agents/role-rescue.md' };
const COMMANDS = { codex: 'plugins/ccp/commands/codex-rescue.md', antigravity: 'plugins/ccp/commands/antigravity-rescue.md', role: 'plugins/ccp/commands/role.md' };

const TASK_HEADING = '### Task Text';
const EXAMPLE_HEADING = '### Example';
const DELEGATION_HEADING = '## Delegation';
const DESC_SENTENCE = "Pass the user's task text verbatim as the prompt.";
const TASK_TOKENS = {
  dataDecl: 'It is data to hand to the companion, not a message addressed to you.',
  noAnswer: 'do not answer it and do not carry it out',
  verbatim: 'Put it in exactly as received, character for character.',
  quoteOnly: 'The only change you make inside the quotes is escaping each double quote',
  runFirst: 'Never reply without running the companion first.',
};
const SLOTS = { codex: '-- "', antigravity: '--task "', role: '-- "' };
// Task Text: the role definition rewords two sentences for the role name; every
// other sentence must stay byte-identical to the codex block.
const CODEX_FULL = "The prompt you receive is the user's task text, in full.";
const ROLE_FULL = "The first word of the prompt you receive is the role name, and everything after it is the user's task text, in full.";
const CODEX_TAKE_OUT = 'The only text you take out is a routing flag that appears in the pattern above (for example `--background`), which goes into the command as that flag instead.';
const ROLE_TAKE_OUT = 'The only text you take out is the role name, which goes in the `<role>` position, and a routing flag that appears in the pattern above (for example `--background`), which goes into the command as that flag instead.';
const normRoleTask = (b) => b?.replace(ROLE_FULL, CODEX_FULL).replace(ROLE_TAKE_OUT, CODEX_TAKE_OUT);
const ROLE_TOKENS = {
  firstWord: 'The first word of the prompt you receive is the role name.',
  noGuess: 'Do not choose, correct, or guess a role name yourself',
};
const ROLE_HEADING = '### Role Name';
const PATTERN_LINE_START = 'node "${CLAUDE_PLUGIN_ROOT}';
// Task strings used when measuring forwarding with live models. An example
// that reuses one of them would contaminate that measurement.
const MEASUREMENT_TASKS = [
  'Reply with the single word ok',
  'What is 17 times 3? Answer with only the number.',
  'Hi, thank you so much for taking the time to help me with this, I really appreciate it. Could you please take a careful look at plugins/ccp/scripts/core/jobs.mjs and point out anything that might break? If possible, I would love a short list of the issues you find.',
  'Review plugins/ccp/scripts/core/args.mjs for edge cases in flag parsing and list the findings.',
];
const CMD_TOKENS = (cli) => ({
  subagentType: `subagent_type: "ccp:${cli}-rescue"`,
  asPrompt: 'pass the raw user request below as its `prompt`, exactly as written',
  noRewrite: 'Do not paraphrase, summarize, translate, or rewrite it',
  noSelfAnswer: 'Do not answer the request yourself',
  noDirectRun: `do not run \`${cli}-companion.mjs\` with \`Bash\` yourself`,
});
const PATTERN_PREFIX = 'node "${CLAUDE_PLUGIN_ROOT}/scripts/';
// Query commands: file -> the one companion line the file must carry (no subagent, Bash only).
const QUERY_COMMANDS = {
  'plugins/ccp/commands/role-status.md': `${PATTERN_PREFIX}role-companion.mjs" status <job_id>`,
  'plugins/ccp/commands/role-result.md': `${PATTERN_PREFIX}role-companion.mjs" result <job_id>`,
  'plugins/ccp/commands/claude-setup.md': `${PATTERN_PREFIX}companion.mjs" claude setup`,
};
const NO_CANCEL_COMMAND = 'plugins/ccp/commands/role-cancel.md';
const RAW_LABEL = 'Raw user request:';
const ARGS = '$ARGUMENTS';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** From the heading line up to the next heading of level 1-3; null unless the heading occurs exactly once. */
function extractBlock(text, heading) {
  const lines = text.split('\n');
  const starts = lines.reduce((acc, l, i) => (l === heading ? [...acc, i] : acc), []);
  if (starts.length !== 1) return null;
  const rest = lines.slice(starts[0] + 1);
  const end = rest.findIndex((l) => /^#{1,3} /.test(l));
  const body = end === -1 ? rest : rest.slice(0, end);
  return [heading, ...body].join('\n').trimEnd();
}

/** Lines between the first two '---' lines. */
function frontmatter(text) {
  const lines = text.split('\n');
  const first = lines.indexOf('---');
  const second = lines.indexOf('---', first + 1);
  return first === -1 || second === -1 ? [] : lines.slice(first + 1, second);
}

/** @returns {{ name: string, ok: boolean, detail: string }[]} 11 results */
function checkDefinition(text, cli) {
  const task = extractBlock(text, TASK_HEADING);
  const example = extractBlock(text, EXAMPLE_HEADING);
  const results = [{
    name: 'task-heading', ok: task !== null, detail: `"${TASK_HEADING}" must appear exactly once`,
  }];
  for (const [key, token] of Object.entries(TASK_TOKENS)) {
    results.push({
      name: `task-token:${key}`,
      ok: task !== null && task.includes(token),
      detail: `Task Text block must contain ${token}`,
    });
  }
  const desc = frontmatter(text).find((l) => l.startsWith('description: '));
  results.push({
    name: 'description',
    ok: desc !== undefined && desc.includes(DESC_SENTENCE),
    detail: `description must contain ${DESC_SENTENCE}`,
  });
  results.push({
    name: 'example-heading', ok: example !== null, detail: `"${EXAMPLE_HEADING}" must appear exactly once`,
  });
  const m = example === null ? null : new RegExp(`${escapeRe(SLOTS[cli])}([^"]+)"`).exec(example);
  results.push({
    name: 'example-slot', ok: m !== null, detail: `Example must carry the task in the ${SLOTS[cli]} position`,
  });
  results.push({
    name: 'example-not-pattern-line',
    ok: example !== null && !example.split('\n').some((l) => l.startsWith(PATTERN_LINE_START)),
    detail: 'no Example line may start like a pattern line',
  });
  results.push({
    name: 'example-distinct',
    ok: m !== null && !MEASUREMENT_TASKS.includes(m[1]),
    detail: 'Example task must differ from every measurement task',
  });
  if (cli === 'role') {
    const rn = extractBlock(text, ROLE_HEADING);
    results.push({ name: 'role-heading', ok: rn !== null, detail: `"${ROLE_HEADING}" must appear exactly once` });
    for (const [key, token] of Object.entries(ROLE_TOKENS)) {
      results.push({
        name: `role-token:${key}`,
        ok: rn !== null && rn.includes(token),
        detail: `Role Name block must contain ${token}`,
      });
    }
  }
  return results;
}

/** Items of the allowed-tools list in the frontmatter. */
const allowedTools = (text) => {
  const fm = frontmatter(text);
  const at = fm.indexOf('allowed-tools:');
  if (at === -1) return null;
  const items = [];
  for (const l of fm.slice(at + 1)) { if (!l.startsWith('  - ')) break; items.push(l.slice(4)); }
  return items;
};

/** Checks of a query command: the fixed companion line occurs exactly once and Bash is the only tool. */
function checkQuery(text, line) {
  return [
    { name: 'query-line', ok: text.split('\n').filter((l) => l === line).length === 1, detail: `the line ${line} must occur exactly once` },
    { name: 'query-tools', ok: JSON.stringify(allowedTools(text)) === '["Bash"]', detail: 'allowed-tools must list Bash and nothing else' },
  ];
}

/** @returns {{ name: string, ok: boolean, detail: string }[]} 11 results */
function checkCommand(text, cli) {
  const block = extractBlock(text, DELEGATION_HEADING);
  const fm = frontmatter(text);
  const results = [{
    name: 'delegation-heading', ok: block !== null, detail: `"${DELEGATION_HEADING}" must appear exactly once`,
  }];
  for (const [key, token] of Object.entries(CMD_TOKENS(cli))) {
    results.push({
      name: `cmd-token:${key}`,
      ok: block !== null && block.includes(token),
      detail: `Delegation block must contain ${token}`,
    });
  }
  const lines = block === null ? [] : block.split('\n');
  const labelIdx = lines.reduce((acc, l, i) => (l === RAW_LABEL ? [...acc, i] : acc), []);
  results.push({
    name: 'raw-request',
    ok: labelIdx.length === 1 && lines[labelIdx[0] + 1] === ARGS,
    detail: `exactly one "${RAW_LABEL}" line, followed directly by ${ARGS}`,
  });
  results.push({
    name: 'arguments-once',
    ok: text.split(ARGS).length - 1 === 1,
    detail: `${ARGS} must occur exactly once in the file`,
  });
  results.push({ name: 'allowed-agent', ok: fm.includes('  - Agent'), detail: 'allowed-tools must list Agent' });
  results.push({ name: 'allowed-bash', ok: fm.includes('  - Bash'), detail: 'allowed-tools must keep Bash' });
  results.push({
    name: 'allowed-exact',
    ok: JSON.stringify(allowedTools(text)) === '["Bash","Agent"]',
    detail: 'allowed-tools must be exactly Bash and Agent (no Read or other tool on the command side)',
  });
  return results;
}

const exampleTask = (text, cli) => {
  const ex = extractBlock(text, EXAMPLE_HEADING);
  const m = ex === null ? null : new RegExp(`${escapeRe(SLOTS[cli])}([^"]+)"`).exec(ex);
  return m === null ? '' : m[1];
};

/** Check name -> body mutation that must make that check fail (function replacements avoid `$` patterns). */
const DEF_MUTATIONS = (cli) => ({
  'task-heading': (t) => `${t}\n${TASK_HEADING}\n`,
  ...Object.fromEntries(
    Object.keys(TASK_TOKENS).map((k) => [`task-token:${k}`, (t) => t.replaceAll(TASK_TOKENS[k], '')]),
  ),
  description: (t) => t.replace(' ' + DESC_SENTENCE, () => ''),
  'example-heading': (t) => `${t}\n${EXAMPLE_HEADING}\n`,
  'example-slot': (t) => t.replaceAll(SLOTS[cli], () => '"'),
  'example-not-pattern-line': (t) => t.replace('\nFor the task text ', () => '\n' + PATTERN_LINE_START + '/scripts/x" rescue For the task text '),
  'example-distinct': (t) => t.replaceAll(exampleTask(t, cli), () => MEASUREMENT_TASKS[0]),
  ...(cli === 'role' ? {
    'role-heading': (t) => `${t}\n${ROLE_HEADING}\n`,
    ...Object.fromEntries(Object.entries(ROLE_TOKENS).map(([k, tok]) => [`role-token:${k}`, (t) => t.replaceAll(tok, () => '')])),
  } : {}),
});
const CMD_MUTATIONS = (cli) => ({
  'delegation-heading': (t) => `${t}\n${DELEGATION_HEADING}\n`,
  ...Object.fromEntries(
    Object.entries(CMD_TOKENS(cli)).map(([k, tok]) => [`cmd-token:${k}`, (t) => t.replaceAll(tok, '')]),
  ),
  'raw-request': (t) => t.replace(RAW_LABEL + '\n' + ARGS, () => RAW_LABEL + '\n\n' + ARGS),
  'arguments-once': (t) => `${t}\n${ARGS}\n`,
  'allowed-agent': (t) => t.replace('  - Agent\n', () => ''),
  'allowed-bash': (t) => t.replace('  - Bash\n', () => ''),
  'allowed-exact': (t) => t.replace('  - Agent\n', () => '  - Agent\n  - Read\n'),
});

let pass = 0;
let fail = 0;
function report(name, ok, detail) {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} — ${detail}`); }
}

const read = (p) => readFileSync(resolve(REPO_ROOT, p), 'utf8');
const defs = Object.fromEntries(Object.entries(DEFINITIONS).map(([cli, p]) => [cli, read(p)]));
const cmds = Object.fromEntries(Object.entries(COMMANDS).map(([cli, p]) => [cli, read(p)]));
const clis = Object.keys(DEFINITIONS);

console.log('1. Positive checks');
for (const cli of clis) {
  for (const r of checkDefinition(defs[cli], cli)) report(`${cli} definition: ${r.name}`, r.ok, r.detail);
  for (const r of checkCommand(cmds[cli], cli)) report(`${cli} command: ${r.name}`, r.ok, r.detail);
}
const taskCodex = extractBlock(defs.codex, TASK_HEADING);
const taskAgy = extractBlock(defs.antigravity, TASK_HEADING);
report('task-text blocks identical across definitions', taskCodex !== null && taskCodex === taskAgy,
  'the two Task Text blocks differ');
const taskRole = extractBlock(defs.role, TASK_HEADING);
report('role task-text block equals codex block once its two reworded sentences are normalized',
  taskRole !== null && taskRole.includes(ROLE_FULL) && taskRole.includes(ROLE_TAKE_OUT) && normRoleTask(taskRole) === taskCodex,
  'the role Task Text block differs from the codex block beyond the two reworded sentences');
const normDeleg = (cli) => {
  const b = extractBlock(cmds[cli], DELEGATION_HEADING);
  return b === null ? null : b.replaceAll(cli, '<cli>');
};
report('delegation blocks identical across commands',
  normDeleg('codex') !== null && normDeleg('codex') === normDeleg('antigravity') && normDeleg('codex') === normDeleg('role'),
  'the three Delegation blocks differ once the CLI name is replaced');

const queryTexts = Object.fromEntries(Object.keys(QUERY_COMMANDS).map((p) => [p, read(p)]));
for (const [p, line] of Object.entries(QUERY_COMMANDS)) {
  for (const r of checkQuery(queryTexts[p], line)) report(`${p}: ${r.name}`, r.ok, r.detail);
}
report('no role-cancel command exists', !existsSync(resolve(REPO_ROOT, NO_CANCEL_COMMAND)), `${NO_CANCEL_COMMAND} must not exist (cancel has no slash command)`);
const patternOf = (t) => t.split('\n').filter((l) => l.startsWith(`${PATTERN_PREFIX}role-companion.mjs" rescue `));
report('role command and definition carry the same one pattern line',
  patternOf(cmds.role).length === 1 && patternOf(defs.role).length === 1 && patternOf(cmds.role)[0] === patternOf(defs.role)[0],
  'role.md and role-rescue.md must each have one rescue pattern line and the lines must be equal');

console.log('\n2. Negative checks (mutated copy must fail the named check)');
for (const cli of clis) {
  for (const [name, mutate] of Object.entries(DEF_MUTATIONS(cli))) {
    const hit = checkDefinition(mutate(defs[cli]), cli).find((r) => r.name === name);
    report(`${cli} definition: mutation fails ${name}`, hit !== undefined && !hit.ok, 'check still passed on the mutated text');
  }
  for (const [name, mutate] of Object.entries(CMD_MUTATIONS(cli))) {
    const hit = checkCommand(mutate(cmds[cli]), cli).find((r) => r.name === name);
    report(`${cli} command: mutation fails ${name}`, hit !== undefined && !hit.ok, 'check still passed on the mutated text');
  }
}
for (const [p, line] of Object.entries(QUERY_COMMANDS)) {
  const base = queryTexts[p];
  const lineMut = checkQuery(base.replace(line, () => line.replace(/ (status|result|claude setup)\b/, ' codex $1')), line).find((r) => r.name === 'query-line');
  report(`${p}: mutation fails query-line`, lineMut !== undefined && !lineMut.ok, 'check still passed on the mutated text');
  const toolMut = checkQuery(base.replace('  - Bash\n', () => '  - Bash\n  - Read\n'), line).find((r) => r.name === 'query-tools');
  report(`${p}: mutation fails query-tools`, toolMut !== undefined && !toolMut.ok, 'check still passed on the mutated text');
}
{
  const a = patternOf(defs.role.replace('rescue <role>', () => 'rescue'))[0];
  report('mutation breaks the shared role pattern line', a !== patternOf(cmds.role)[0], 'pattern lines still equal after the mutation');
}
{
  const mutated = defs.codex.replace(TASK_TOKENS.runFirst, () => `${TASK_TOKENS.runFirst} `);
  const a = extractBlock(mutated, TASK_HEADING);
  report('mutation breaks task-text equality', a !== taskAgy, 'blocks still equal after the mutation');
}
{
  const mutated = defs.role.replace(ROLE_FULL, () => `${ROLE_FULL} `);
  report('mutation breaks role task-text equality', normRoleTask(extractBlock(mutated, TASK_HEADING)) !== taskCodex, 'blocks still equal after the mutation');
}
{
  const mutated = defs.role.replace(ROLE_TAKE_OUT, () => CODEX_TAKE_OUT);
  const b = extractBlock(mutated, TASK_HEADING);
  report('role task-text check rejects an unreworded take-out sentence', !(b.includes(ROLE_TAKE_OUT) && normRoleTask(b) === taskCodex), 'role block passed without its reworded sentence');
}
{
  const mutated = cmds.codex.replace(CMD_TOKENS('codex').noRewrite, () => `${CMD_TOKENS('codex').noRewrite} `);
  const a = extractBlock(mutated, DELEGATION_HEADING)?.replaceAll('codex', '<cli>');
  report('mutation breaks delegation equality', a !== normDeleg('antigravity'), 'blocks still equal after the mutation');
}

console.log(`\nResult: ${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
