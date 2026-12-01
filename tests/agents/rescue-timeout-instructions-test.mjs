#!/usr/bin/env node
/**
 * Static check of the three rescue subagent definitions (codex, antigravity, role).
 *
 * Verifies that each definition carries the Bash tool-call parameter block
 * (timeout value, foreground --timeout-ms rule, moved-to-background handling),
 * that the codex and antigravity blocks are byte-identical and the role block
 * equals them once its one flag-position phrase is normalized, that the allowed command pattern
 * includes [--timeout-ms N], that the tool whitelist stays Bash-only, that the
 * frontmatter keeps `model: haiku` and `disallowedTools: ["mcp__*"]`, and that
 * the no-retry-or-fallback prohibition sentence is present.
 * Every check also has a negative twin: a mutated copy of the definition must
 * make exactly that check fail, so no check is vacuous.
 *
 * Usage:  node tests/agents/rescue-timeout-instructions-test.mjs
 * Exit:   0 when there are no failures, 1 otherwise (unreadable files throw).
 *
 * This proves the wording is present only; it does not prove that a model
 * follows it.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const FILES = {
  codex: 'plugins/ccp/agents/codex-rescue.md',
  antigravity: 'plugins/ccp/agents/antigravity-rescue.md',
  role: 'plugins/ccp/agents/role-rescue.md',
};
const HEADING = '### Bash Tool Call Parameters';
const TOKENS = {
  timeoutParam: '`timeout: 600000`',
  unconditional: 'foreground and background calls alike',
  fgFlag: '`--timeout-ms 540000`',
  userValue: "pass the user's value unchanged",
  noBgFlag: 'Never add `--timeout-ms` to a `--background` call',
  movedNotice: 'moved to the background',
  noRerun: 'Do not run the companion again',
};
// The flag goes right after `rescue` for codex and antigravity, right after the role name for role.
const FLAG_PLACE = {
  codex: 'immediately after `rescue`, before every other argument',
  antigravity: 'immediately after `rescue`, before every other argument',
  role: 'immediately after the role name, before every other argument',
};
const FLAG_PLACE_ROLE_PHRASE = 'immediately after the role name';
const FLAG_PLACE_RESCUE_PHRASE = 'immediately after `rescue`';
const PATTERN_FLAG = '[--timeout-ms N]';
const TOOLS_LINE = 'tools: ["Bash"]';
const MODEL_LINE = 'model: haiku';
const DISALLOWED_LINE = 'disallowedTools: ["mcp__*"]';
const NO_FALLBACK = '4. **No retry, recovery, or fallback** — If you receive an error envelope, return it unchanged to the main agent. Fallback decisions are the responsibility of main Claude (no-automatic-fallback principle).';

/** From the HEADING line up to the next heading of level 1-3; null unless HEADING occurs exactly once. */
function extractBlock(text) {
  const lines = text.split('\n');
  const starts = lines.reduce((acc, l, i) => (l === HEADING ? [...acc, i] : acc), []);
  if (starts.length !== 1) return null;
  const rest = lines.slice(starts[0] + 1);
  const end = rest.findIndex((l) => /^#{1,3} /.test(l));
  const body = end === -1 ? rest : rest.slice(0, end);
  return [HEADING, ...body].join('\n').trimEnd();
}

/** Lines between the first two '---' lines. */
function frontmatterLines(text) {
  const lines = text.split('\n');
  const first = lines.indexOf('---');
  const second = lines.indexOf('---', first + 1);
  return first === -1 || second === -1 ? [] : lines.slice(first + 1, second);
}

/** All 15 checks for one definition file, passes included. */
function checkDefinition(text, cli) {
  const block = extractBlock(text);
  const results = [{
    name: 'heading',
    ok: block !== null,
    detail: `"${HEADING}" must appear exactly once`,
  }];
  for (const [key, token] of Object.entries({ ...TOKENS, flagPlace: FLAG_PLACE[cli] })) {
    results.push({
      name: `token:${key}`,
      ok: block !== null && block.includes(token),
      detail: `block must contain ${token}`,
    });
  }
  const re = new RegExp(`^node "\\$\\{CLAUDE_PLUGIN_ROOT\\}/scripts/${cli}-companion\\.mjs" rescue `);
  const patternLines = text.split('\n').filter((l) => re.test(l));
  results.push({
    name: 'pattern',
    ok: patternLines.length === 1 && patternLines[0].includes(PATTERN_FLAG),
    detail: `exactly one ${cli} pattern line containing ${PATTERN_FLAG} (found ${patternLines.length})`,
  });
  results.push({
    name: 'tools',
    ok: text.split('\n').includes(TOOLS_LINE),
    detail: `line ${TOOLS_LINE} must be present`,
  });
  const fm = frontmatterLines(text);
  results.push({ name: 'model', ok: fm.includes(MODEL_LINE), detail: `frontmatter line ${MODEL_LINE} must be present` });
  results.push({ name: 'disallowed', ok: fm.includes(DISALLOWED_LINE), detail: `frontmatter line ${DISALLOWED_LINE} must be present` });
  results.push({ name: 'no-fallback', ok: text.split('\n').includes(NO_FALLBACK), detail: 'the prohibition item 4 line must be present verbatim' });
  return results;
}

/** Check name -> body mutation that must make that check fail. */
const MUTATIONS = (cli) => ({
  heading: (t) => `${t}\n${HEADING}\n`,
  ...Object.fromEntries(
    Object.entries({ ...TOKENS, flagPlace: FLAG_PLACE[cli] }).map(([k, tok]) => [`token:${k}`, (t) => t.replaceAll(tok, '')]),
  ),
  pattern: (t) => t.replaceAll(PATTERN_FLAG, ''),
  tools: (t) => t.replace(TOOLS_LINE, 'tools: ["Bash", "Read"]'),
  model: (t) => t.replace(MODEL_LINE, 'model: sonnet'),
  disallowed: (t) => t.replace(`${DISALLOWED_LINE}\n`, () => ''),
  'no-fallback': (t) => t.replace(NO_FALLBACK, () => '4. **Retry on error** — If you receive an error envelope, retry once.'),
});

let pass = 0;
let fail = 0;
function report(name, ok, detail) {
  if (ok) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} — ${detail}`); }
}

const texts = Object.fromEntries(
  Object.entries(FILES).map(([cli, p]) => [cli, readFileSync(resolve(REPO_ROOT, p), 'utf8')]),
);

console.log('1. Positive checks');
for (const cli of Object.keys(FILES)) {
  for (const r of checkDefinition(texts[cli], cli)) report(`${cli}: ${r.name}`, r.ok, r.detail);
}
const blockCodex = extractBlock(texts.codex);
const blockAgy = extractBlock(texts.antigravity);
report('blocks identical across files', blockCodex !== null && blockCodex === blockAgy,
  'the two Bash Tool Call Parameters blocks differ');
const blockRole = extractBlock(texts.role, HEADING);
report('role block equals codex block once the flag-position phrase is normalized',
  blockRole !== null && blockRole.replace(FLAG_PLACE_ROLE_PHRASE, FLAG_PLACE_RESCUE_PHRASE) === blockCodex,
  'the role block differs from the codex block beyond the flag-position phrase');

console.log('\n2. Negative checks (mutated copy must fail exactly the named check)');
for (const cli of Object.keys(FILES)) {
  for (const [name, mutate] of Object.entries(MUTATIONS(cli))) {
    const hit = checkDefinition(mutate(texts[cli]), cli).find((r) => r.name === name);
    report(`${cli}: mutation fails ${name}`, hit !== undefined && !hit.ok, 'check still passed on the mutated text');
  }
}
{
  const mutated = texts.codex.replace(TOKENS.noRerun, `${TOKENS.noRerun} `);
  const a = extractBlock(mutated);
  const b = extractBlock(texts.antigravity);
  report('mutation breaks block equality', a !== b, 'blocks still equal after the mutation');
}
{
  const mutated = texts.role.replace(TOKENS.noRerun, `${TOKENS.noRerun} `);
  const a = extractBlock(mutated, HEADING)?.replace(FLAG_PLACE_ROLE_PHRASE, FLAG_PLACE_RESCUE_PHRASE);
  report('mutation breaks role block equality', a !== blockCodex, 'role block still equals the codex block after the mutation');
}

console.log(`\nResult: ${pass} pass, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
