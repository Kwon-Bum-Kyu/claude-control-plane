// Documentation checks: what the user documents say, compared with what the code and the plugin files say.
// Only mechanical comparisons live here (name lists, counts, sets, exact old phrases); whether a sentence means the
// right thing is a review job. Documents are read from the repository the tests live in, the plugin from t.pluginPath().
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LANGS = ['ko', 'en'];
const doc = (lang, name) => join(REPO, 'docs', lang, name);
/** Throws when the file is missing: a missing document is a failure of the scenario that needs it. */
const read = (path) => readFileSync(path, 'utf8');
const docsOf = (lang) => readdirSync(join(REPO, 'docs', lang)).filter((f) => f.endsWith('.md')).sort();
const walk = (dir) => readdirSync(dir, { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));

/** Lines outside code fences, and the number of fenced blocks. */
function scan(text) {
  const prose = [];
  let fences = 0;
  let open = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) { open = !open; if (open) fences += 1; continue; }
    if (!open) prose.push(line);
  }
  return { prose, fences };
}
const headings = (text, level) => scan(text).prose.filter((l) => l.startsWith(`${'#'.repeat(level)} `)).length;
const tableRows = (text, firstCell) => scan(text).prose.filter((l) => l.startsWith(`| ${firstCell}`));
const codesIn = (text) => [...new Set(text.match(/CCP-[A-Z]+-\d{3}/g) ?? [])].sort();

export const scenarios = [
  // The only allow-list pattern for the role layer is the public entry point. The internal entry points take a resolved
  // runner definition on the command line and skip the global-config checks, so they must never appear inside `Bash(`.
  { name: 'docs-surface-allowlist', async run(t) {
    const files = [
      ...readdirSync(t.pluginPath('agents')).map((f) => join(t.pluginPath('agents'), f)),
      ...readdirSync(t.pluginPath('commands')).map((f) => join(t.pluginPath('commands'), f)),
      ...LANGS.flatMap((l) => ['roles.md', 'architecture.md'].map((n) => doc(l, n))),
    ].filter((f) => existsSync(f) || (t.ok(false, `${relative(REPO, f)} exists`), false));
    const patterns = [];
    for (const f of files) {
      for (const m of read(f).matchAll(/Bash\(([^)\n]*)\)/g)) patterns.push({ file: relative(REPO, f), pattern: m[1] });
    }
    const roleOnes = patterns.filter((p) => p.pattern.includes('role-companion'));
    t.ok(roleOnes.length > 0, 'the allow-list pattern of the public entry point is documented somewhere', JSON.stringify(patterns));
    for (const p of roleOnes) {
      t.ok(/scripts\/role-companion\.mjs \*$/.test(p.pattern), `${p.file}: the role pattern ends in "role-companion.mjs *"`, p.pattern);
    }
    for (const p of patterns) {
      t.ok(!/role\/(target|fanout)\.mjs/.test(p.pattern), `${p.file}: no internal entry point inside Bash( )`, p.pattern);
    }
    // The reason sentence sits on one line that names the internal entry point and the allow list.
    const reason = { ko: /허용 목록/, en: /allow list/i };
    for (const lang of LANGS) {
      const lines = read(doc(lang, 'architecture.md')).split('\n');
      t.ok(lines.some((l) => l.includes('role/target.mjs')), `${lang} architecture names role/target.mjs`);
      t.ok(lines.some((l) => l.includes('role/target.mjs') && reason[lang].test(l)),
        `${lang} architecture gives the reason on the line that names role/target.mjs`);
    }
  } },

  // Every role document exists in both languages.
  { name: 'docs-roles-pair-exists', async run(t) {
    for (const lang of LANGS) t.ok(existsSync(doc(lang, 'roles.md')), `docs/${lang}/roles.md exists`);
  } },

  // Same file names, same number of `##` and `###` headings and fenced code blocks, same error codes per file.
  { name: 'docs-symmetry', async run(t) {
    const [ko, en] = LANGS.map(docsOf);
    t.eq(en, ko, 'docs/en has the same file names as docs/ko');
    for (const name of ko.filter((n) => en.includes(n))) {
      const [a, b] = LANGS.map((l) => read(doc(l, name)));
      t.eq(headings(b, 2), headings(a, 2), `${name}: number of "##" headings`);
      t.eq(headings(b, 3), headings(a, 3), `${name}: number of "###" headings`);
      t.eq(scan(b).fences, scan(a).fences, `${name}: number of fenced code blocks`);
      t.eq(codesIn(b), codesIn(a), `${name}: error codes mentioned`);
    }
  } },

  // Old claims that stopped being true with the role layer, in both languages.
  { name: 'docs-no-stale-claims', async run(t) {
    const stale = {
      ko: ['`--model`은 Codex 전용', '`cancel`은 Codex 전용', '세 개뿐', '두 어댑터(', '두 어댑터가 선언', '두 어댑터는 공유', '두 어댑터 모두', '9개 슬래시 커맨드'],
      en: ['`--model` are Codex-only', '`cancel` is Codex-only', 'three subagents', 'only three', 'the two adapters (', 'both adapters must', 'both adapters inherit', 'by both adapters', '9 slash commands'],
    };
    for (const lang of LANGS) {
      for (const name of docsOf(lang)) {
        const text = read(doc(lang, name));
        for (const phrase of stale[lang]) t.ok(!text.toLowerCase().includes(phrase.toLowerCase()), `${lang}/${name}: no "${phrase}"`);
      }
    }
    // Positive counterparts. The agy --model row no longer says "not declared" and names the new error code.
    const notDeclared = { ko: '선언하지 않습니다', en: 'Not declared' };
    for (const lang of LANGS) {
      const rows = tableRows(read(doc(lang, 'slash-commands.md')), '`--model NAME`');
      t.eq(rows.length, 1, `${lang} slash-commands: one --model row in the flag table`);
      t.ok(!rows[0]?.includes(notDeclared[lang]), `${lang} slash-commands: the --model row does not call the flag undeclared`);
      t.ok(rows[0]?.includes('CCP-AG-003'), `${lang} slash-commands: the --model row names CCP-AG-003`);
      // The cancel paragraph says which jobs can be cancelled.
      const cancel = scan(read(doc(lang, 'slash-commands.md'))).prose.filter((l) => l.startsWith('`cancel`'));
      t.eq(cancel.length, 1, `${lang} slash-commands: one paragraph about cancel`);
      t.ok(/claude/i.test(cancel[0] ?? ''), `${lang} cancel paragraph names claude`);
      t.ok(/fanout/.test(cancel[0] ?? ''), `${lang} cancel paragraph names the fanout mode`);
      t.ok(/role-companion\.mjs cancel/.test(cancel[0] ?? ''), `${lang} cancel paragraph gives the role-companion command`);
    }
  } },

  // The command list of the document is the file list of commands/, and so is the number it states.
  { name: 'docs-command-list-matches-files', async run(t) {
    const stems = readdirSync(t.pluginPath('commands')).filter((f) => f.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).sort();
    const count = { ko: /(\d+)개 슬래시 커맨드/, en: /(\d+) slash commands/ };
    for (const lang of LANGS) {
      const text = read(doc(lang, 'slash-commands.md'));
      const listed = tableRows(text, '`/ccp:').map((l) => l.match(/^\| `\/ccp:([a-z-]+)`/)?.[1]).sort();
      t.eq(listed, stems, `${lang}: commands in the table = files in commands/`);
      t.eq(Number(text.match(count[lang])?.[1]), stems.length, `${lang}: stated number of commands`);
    }
  } },

  // details.mode values: the document table lists the schema enum, nothing more and nothing less.
  { name: 'docs-mode-values-match-schema', async run(t) {
    const schema = JSON.parse(read(t.pluginPath('schemas/envelope.schema.json')));
    const modes = [...schema.$defs.details.properties.mode.enum].sort();
    for (const lang of LANGS) {
      // The table whose header cell is `details.mode`: its body rows are the values.
      const prose = scan(read(doc(lang, 'slash-commands.md'))).prose;
      const head = prose.findIndex((l) => l.startsWith('| `details.mode` |'));
      t.ok(head >= 0, `${lang}: a table with the header cell details.mode exists`);
      const rows = [];
      for (let i = head + 2; head >= 0 && prose[i]?.startsWith('| `'); i += 1) rows.push(prose[i]);
      const listed = rows.map((l) => l.match(/^\| `([a-z_]+)`/)[1]).sort();
      t.eq(listed, modes, `${lang}: mode values in the document = schema enum`);
    }
    for (const lang of LANGS) {
      const arch = read(doc(lang, 'architecture.md'));
      for (const mode of ['claude', 'runner', 'fanout']) t.ok(arch.includes(`\`${mode}\``), `${lang} architecture names the mode ${mode}`);
    }
  } },

  // Declared facts of the adapters: flags, subcommands, error codes the documents rely on.
  { name: 'docs-adapter-facts', async run(t) {
    const adapters = {};
    for (const id of ['antigravity', 'claude', 'codex']) adapters[id] = (await t.importPlugin(`scripts/adapters/${id}.mjs`)).default;
    for (const id of Object.keys(adapters)) t.ok(adapters[id].supports.flags.model, `${id} declares --model`);
    t.ok(adapters.antigravity.errors['CCP-AG-003'], 'antigravity has CCP-AG-003');
    const label = { antigravity: { ko: 'Antigravity', en: 'Antigravity' }, claude: { ko: 'Claude', en: 'Claude' }, codex: { ko: 'Codex', en: 'Codex' } };
    const sentence = {
      ko: (name) => new RegExp(`${name}가 선언하는 서브커맨드는 ([^.]+?)입니다\\.`),
      en: (name) => new RegExp(`The subcommands ${name} declares are ([^.]+)\\.`),
    };
    for (const lang of LANGS) {
      const text = read(doc(lang, 'slash-commands.md'));
      for (const [id, a] of Object.entries(adapters)) {
        const m = text.match(sentence[lang](label[id][lang]));
        t.ok(m, `${lang}: a sentence lists the subcommands ${id} declares`);
        const listed = [...(m?.[1].matchAll(/`([a-z-]+)`/g) ?? [])].map((x) => x[1]).sort();
        t.eq(listed, a.supports.subcommands.filter((s) => s !== 'task-worker').sort(), `${lang}: subcommands of ${id}`);
      }
    }
  } },

  // Every error code a document names is defined as a catalog key somewhere in the plugin scripts.
  { name: 'docs-error-codes-exist-in-catalog', async run(t) {
    // Not an error code: the prefix router-decide.mjs puts on its decision summary.
    const notErrors = new Set(['CCP-ROUTER-002']);
    const defined = new Set(walk(t.pluginPath('scripts')).filter((f) => f.endsWith('.mjs'))
      .flatMap((f) => [...read(f).matchAll(/'(CCP-[A-Z]+-\d{3})':/g)].map((m) => m[1])));
    for (const lang of LANGS) {
      for (const name of docsOf(lang)) {
        for (const code of codesIn(read(doc(lang, name))).filter((c) => !notErrors.has(c))) t.ok(defined.has(code), `${lang}/${name}: ${code} is defined in a catalog`);
      }
    }
  } },

  // The limits the architecture documents state for the session-start check equal the ones in the hook.
  { name: 'docs-boot-check-limits', async run(t) {
    const hook = read(t.pluginPath('hooks/boot-check.js'));
    const hooks = JSON.parse(read(t.pluginPath('hooks/hooks.json')));
    const probeMs = Number(hook.match(/BOOT_PROBE_TIMEOUT_MS = (\d+)/)?.[1]);
    const hookSec = hooks.hooks.SessionStart.flatMap((g) => g.hooks).find((h) => h.command.includes('boot-check'))?.timeout;
    const stated = { ko: [`${probeMs / 1000}초`, `${hookSec}초`], en: [`${probeMs / 1000} seconds`, `${hookSec}-second`] };
    for (const lang of LANGS) {
      const line = read(doc(lang, 'architecture.md')).split('\n').find((l) => l.startsWith('- `boot-check.js`')) ?? '';
      for (const s of stated[lang]) t.ok(line.includes(s), `${lang} architecture states "${s}" on the boot-check item`);
    }
  } },

  // Fact values the role documents state equal the values in the code: limits, version, lookup order, error recoveries.
  { name: 'docs-facts-match-code', async run(t) {
    const src = (rel) => read(t.pluginPath(rel));
    const num = (re, text, what) => { const m = text.match(re); t.ok(m, `${what} found in the code`); return m ? m.slice(1).map(Number) : []; };
    const [minAggregate] = num(/MIN_AGGREGATE_MS = (\d+)/, src('scripts/role/fanout.mjs'), 'MIN_AGGREGATE_MS');
    const [margin] = num(/MARGIN_MS = (\d+)/, src('scripts/role/fanout.mjs'), 'MARGIN_MS');
    const [lo, hi] = num(/targetSpecs\.length < (\d+) \|\| targetSpecs\.length > (\d+)/, src('scripts/role/config.mjs'), 'target count bounds');
    const [tMin, tMax] = num(/pickInt\(flags, 'timeoutMs', undefined, \{ min: (\d+), max: (\d+) \}/, src('scripts/core/runtime.mjs'), 'timeout clamp');
    const claude = (await t.importPlugin('scripts/adapters/claude.mjs')).default;
    const minVersion = claude.version.min;
    const modes = (src('scripts/adapters/claude.mjs').match(/PERMISSION_MODES = \[([^\]]+)\]/)?.[1].match(/'([^']+)'/g) ?? []).map((m) => m.slice(1, -1));
    t.ok(modes.length > 0, 'the permission mode list is found in the claude adapter');
    const home = (p) => p.replace(homedir(), '~');
    const lookup = [`\`${claude.bin.envVar}\``, `\`${home(claude.bin.candidates[0])}\``];
    t.eq(claude.buildArgs({ prompt: 'x' }).join(' ').includes('--permission-mode manual'), true, 'claude passes --permission-mode manual when the role has no permission value');

    const lineWith = (text, needle) => text.split('\n').find((l) => l.includes(needle)) ?? '';
    const roles = Object.fromEntries(LANGS.map((l) => [l, read(doc(l, 'roles.md'))]));
    const must = (lang, text, s, what) => t.ok(text.includes(s), `${lang} roles.md states ${what}: "${s}"`);
    must('ko', roles.ko, `대상은 ${lo}개 이상 ${hi}개 이하입니다`, 'the target count range');
    must('en', roles.en, `There are ${lo} to ${hi} targets`, 'the target count range');
    must('ko', roles.ko, `${tMin}에서 ${tMax} 사이`, 'the timeout_ms range');
    must('en', roles.en, `between ${tMin} and ${tMax}`, 'the timeout_ms range');
    must('ko', lineWith(roles.ko, 'min(대상의 timeout_ms'), `전체 − ${margin}ms`, 'the child time margin');
    must('en', lineWith(roles.en, "min(the target's timeout_ms"), `whole - ${margin} ms`, 'the child time margin');
    must('ko', roles.ko, `전체 시간이 ${minAggregate}ms보다 짧으면`, 'the minimum aggregate time');
    must('en', roles.en, `If the whole time is shorter than ${minAggregate} ms`, 'the minimum aggregate time');
    must('ko', roles.ko, `최소 버전은 ${minVersion}입니다`, 'the claude minimum version');
    must('en', roles.en, `minimum version the adapter declares is ${minVersion}`, 'the claude minimum version');
    must('ko', roles.ko, `${lookup[0]}, ${lookup[1]}, PATH의 \`claude\` 순으로`, 'the claude lookup order');
    must('en', roles.en, `the environment variable ${lookup[0]}, ${lookup[1]}, then \`claude\` on PATH`, 'the claude lookup order');
    must('ko', roles.ko, '`--permission-mode manual`을 항상 넘깁니다', 'the default permission mode of the claude runner');
    must('en', roles.en, '`--permission-mode manual` is always passed', 'the default permission mode of the claude runner');
    for (const lang of LANGS) {
      const line = lineWith(roles[lang], '`acceptEdits`');
      for (const m of modes) t.ok(line.includes(`\`${m}\``), `${lang} roles.md lists the permission mode ${m}`);
    }
    t.ok(read(t.pluginPath('commands/claude-setup.md')).includes(`below ${minVersion}`), 'claude-setup.md names the minimum version');
    must('ko', roles.ko, '**프로젝트 파일의 역할은 `sandbox` 키를 가질 수 없습니다.**', 'the sandbox prohibition rule');
    must('en', roles.en, '**A role in the project file cannot have a `sandbox` key.**', 'the sandbox prohibition rule');

    // The recovery column of the role error table equals the recovery of the catalog entry in the code.
    const catalog = new Map();
    for (const f of walk(t.pluginPath('scripts')).filter((x) => x.endsWith('.mjs'))) {
      const text = read(f);
      for (const m of text.matchAll(/'(CCP-[A-Z]+-\d{3})':\s*\{/g)) {
        const rest = text.slice(m.index + m[0].length);
        const end = rest.search(/\n\s*'CCP-[A-Z]+-\d{3}':/);
        const rec = (end === -1 ? rest : rest.slice(0, end)).match(/recovery: '(\w+)'/)?.[1];
        if (rec) catalog.set(m[1], new Set([...(catalog.get(m[1]) ?? []), rec]));
      }
    }
    for (const lang of LANGS) {
      const rows = scan(roles[lang]).prose.filter((l) => /^\| `CCP-[A-Z]+-\d{3}` \|/.test(l));
      t.eq(rows.length, 15, `${lang} roles.md error table has 15 rows`);
      for (const row of rows) {
        const cells = row.split('|').map((c) => c.trim()).filter(Boolean);
        const code = cells[0].replaceAll('`', '');
        t.eq([...(catalog.get(code) ?? [])], [cells.at(-1)], `${lang} roles.md: recovery of ${code} equals the catalog`);
      }
    }
  } },

  // The CI job that runs the role checks, and the examples in the role document.
  { name: 'docs-ci-and-examples', async run(t) {
    // The step sits in the companion-contract job.
    const lines = read(join(REPO, '.github/workflows/ci.yml')).split('\n');
    const at = lines.findIndex((l) => l === '        run: node tests/companion/role-test.mjs');
    t.ok(at >= 0, 'ci.yml has a step that runs tests/companion/role-test.mjs');
    const job = lines.slice(0, at + 1).reverse().find((l) => /^  [a-z][\w-]*:$/.test(l));
    t.eq(job, '  companion-contract:', 'the role check step is in the companion-contract job');
    t.eq(lines.filter((l) => l.includes('tests/companion/role-test.mjs')).length, 1, 'ci.yml runs the role check exactly once');

    // Every json block of the role documents parses (a block that is only a member list is wrapped in braces).
    for (const lang of LANGS) {
      const blocks = [...read(doc(lang, 'roles.md')).matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
      t.ok(blocks.length >= 5, `${lang} roles.md has json examples`, String(blocks.length));
      blocks.forEach((b, i) => {
        let ok = true;
        try { JSON.parse(b); } catch { try { JSON.parse(`{${b}}`); } catch { ok = false; } }
        t.ok(ok, `${lang} roles.md json block ${i + 1} parses`);
      });
    }

    // The image role section lists three guarantees and five non-guarantees in both languages.
    const heading = { ko: '## 이미지 역할', en: '## Image roles' };
    for (const lang of LANGS) {
      const all = read(doc(lang, 'roles.md')).split('\n');
      const from = all.indexOf(heading[lang]);
      t.ok(from >= 0, `${lang} roles.md has the image role section`);
      const body = all.slice(from + 1, all.findIndex((l, i) => i > from && l.startsWith('## ')));
      const groups = [];
      let prev = false;
      for (const l of body) {
        const isItem = l.startsWith('- ');
        if (isItem) { if (prev) groups[groups.length - 1] += 1; else groups.push(1); }
        prev = isItem;
      }
      t.eq(groups, [3, 5], `${lang} image role section: bullets of guarantees and non-guarantees`);
    }

    // The invocation patterns of the commands and definitions that take --model carry it.
    const patternFiles = ['commands/codex-rescue.md', 'commands/antigravity-rescue.md', 'commands/role.md', 'agents/codex-rescue.md', 'agents/antigravity-rescue.md', 'agents/role-rescue.md'];
    for (const f of patternFiles) {
      const line = read(t.pluginPath(f)).split('\n').find((l) => l.startsWith('node "${CLAUDE_PLUGIN_ROOT}/scripts/') && l.includes(' rescue')) ?? '';
      t.ok(line.includes('[--model NAME]'), `${f}: the invocation pattern carries [--model NAME]`, line);
    }

    // The role PoC directory is gone and only the changelog mentions it.
    const poc = ['poc', 'role-config'].join('/');
    t.ok(!existsSync(join(REPO, poc)), `${poc} does not exist`);
    const grep = spawnSync('git', ['grep', '-l', '-F', poc, '--', '.'], { cwd: REPO, encoding: 'utf8' });
    t.eq(grep.stdout.split('\n').filter(Boolean), ['CHANGELOG.md'], 'only CHANGELOG.md mentions the removed PoC directory', grep.stderr);
  } },

  // The role feature has no config file in the repository: ccp.json appears in documents only.
  { name: 'docs-no-config-file-tracked', async run(t) {
    const git = spawnSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' });
    t.eq(git.status, 0, 'git ls-files ran', git.stderr);
    const tracked = git.stdout.split('\n').filter((p) => p === 'ccp.json' || (p.startsWith('plugins/') && p.endsWith('/ccp.json')));
    t.eq(tracked, [], 'no ccp.json is tracked at the repository root or under plugins/');
    const onDisk = [join(REPO, 'ccp.json'), ...walk(join(REPO, 'plugins')).filter((f) => f.endsWith('/ccp.json'))].filter(existsSync);
    t.eq(onDisk, [], 'no ccp.json at the repository root or under plugins/');
  } },
];
