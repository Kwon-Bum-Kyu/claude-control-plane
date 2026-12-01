// Config loader and role resolver, called directly (no CLI is started).

const BUILTIN = new Set(['codex', 'agy', 'antigravity', 'claude']);
const deps = { isBuiltin: (n) => BUILTIN.has(n) };

async function mods(t) {
  const m = await t.importPlugin('scripts/role/config.mjs');
  const where = () => ({ homeDir: t.sb.home, projectRoot: t.sb.project });
  const load = () => m.loadRoleConfig(where());
  // Returns the RoleError (or null when nothing was thrown).
  const thrown = (fn) => { try { fn(); return null; } catch (e) { return e instanceof m.RoleError ? e : { notRoleError: e }; } };
  const resolve = (name) => m.resolveRole(load(), name, deps);
  return { m, load, thrown, resolve };
}
const expectErr = (t, e, code, parts, label) => {
  t.eq(e?.code, code, `${label}: code`);
  const text = `${e?.message ?? ''}\n${e?.action ?? ''}`;
  for (const p of parts) t.ok(text.includes(p), `${label}: mentions ${p}`, text.slice(0, 300));
};

export const scenarios = [
  { name: 'config-none', async run(t) {
    const { m, load, thrown, resolve } = await mods(t);
    const c = load();
    t.eq([c.roles, c.runners, c.sources], [{}, {}, {}], 'empty config');
    t.eq(c.files, { global: t.configPath('global'), project: t.configPath('project') }, 'both paths reported');
    const e = thrown(() => resolve('review'));
    expectErr(t, e, 'CCP-ROLE-002', ['"review" is not defined', t.configPath('global'), t.configPath('project'), '(none)'], 'undefined role');
    t.ok(m.NAME_RE.test('a-b_1') && !m.NAME_RE.test('A') && !m.NAME_RE.test('1a'), 'name rule');
  } },
  { name: 'config-global-only', async run(t) {
    const { load, resolve } = await mods(t);
    t.writeConfig('global', { runners: { gen: { bin: '/x/gen', args: ['{task}'] } }, roles: { a: { runner: 'codex', model: 'm' } } });
    const c = load();
    t.eq(c.sources, { a: 'global' }, 'source');
    t.eq(Object.keys(c.runners), ['gen'], 'runners');
    t.eq(resolve('a'), { kind: 'single', target: { runner: 'codex', builtin: true, options: { model: 'm' }, def: null } }, 'plan');
  } },
  { name: 'config-project-only', async run(t) {
    const { load, resolve } = await mods(t);
    t.writeConfig('project', { roles: { a: { runner: 'claude' } } });
    t.eq(load().sources, { a: 'project' }, 'source');
    t.eq(resolve('a').target.runner, 'claude', 'plan');
  } },
  { name: 'config-unknown-top-key', async run(t) {
    const { load, thrown } = await mods(t);
    t.writeConfig('global', { roles: {}, extra: 1 });
    expectErr(t, thrown(load), 'CCP-ROLE-002', [t.configPath('global'), 'unknown top-level key "extra"'], 'global');
    t.removeConfig('global');
    t.writeConfig('project', { rolez: {} });
    expectErr(t, thrown(load), 'CCP-ROLE-002', [t.configPath('project'), '"rolez"'], 'project');
    t.writeConfig('project', { roles: [] });
    expectErr(t, thrown(load), 'CCP-ROLE-002', ['"roles" must be an object'], 'roles array');
    t.writeConfig('project', { roles: {} });
    t.writeConfig('global', { runners: 'x' });
    expectErr(t, thrown(load), 'CCP-ROLE-002', ['"runners" must be an object'], 'runners string');
  } },
  { name: 'config-runner-and-targets', async run(t) {
    const { thrown, resolve } = await mods(t);
    t.writeConfig('global', { roles: {
      both: { runner: 'codex', targets: [] }, neither: { model: 'm' }, notobj: 'codex', nullrole: null,
      extrakey: { targets: [{ runner: 'codex' }, { runner: 'claude' }], model: 'x' },
      nested: { targets: [{ runner: 'codex' }, { runner: 'claude', targets: [] }] },
      ok: { targets: [{ runner: 'codex', model: 'a' }, { runner: 'claude' }] },
    } });
    expectErr(t, thrown(() => resolve('both')), 'CCP-ROLE-002', ['exactly one of "runner" or "targets"'], 'both');
    expectErr(t, thrown(() => resolve('neither')), 'CCP-ROLE-002', ['exactly one of "runner" or "targets"'], 'neither');
    expectErr(t, thrown(() => resolve('notobj')), 'CCP-ROLE-002', ['"notobj" must be an object'], 'string role');
    expectErr(t, thrown(() => resolve('nullrole')), 'CCP-ROLE-002', ['"nullrole" must be an object'], 'null role');
    expectErr(t, thrown(() => resolve('extrakey')), 'CCP-ROLE-002', ['found "model"'], 'fan-out extra key');
    expectErr(t, thrown(() => resolve('nested')), 'CCP-ROLE-002', ['target 2 cannot contain "targets"'], 'nested');
    const p = resolve('ok');
    t.eq(p.kind, 'fanout', 'fan-out kind');
    t.eq(p.targets.map((x) => [x.runner, x.options]), [['codex', { model: 'a' }], ['claude', {}]], 'targets keep order');
  } },
  { name: 'config-bad-names', async run(t) {
    const { thrown, resolve } = await mods(t);
    t.writeConfig('global', { roles: { 'Bad': { runner: 'codex' }, ok: { runner: 'Codex' }, ok2: { runner: 'a b' },
      ok3: { targets: [{ runner: 'codex' }, { runner: '1x' }] } } });
    // A role name is checked by the caller (NAME_RE); the resolver still finds it by exact name.
    t.eq(resolve('Bad').target.runner, 'codex', 'name check belongs to the caller');
    for (const r of ['ok', 'ok2', 'ok3']) expectErr(t, thrown(() => resolve(r)), 'CCP-ROLE-002', ['invalid runner name'], r);
  } },
  { name: 'config-merge-replaces-whole-role', async run(t) {
    const { load, resolve } = await mods(t);
    t.writeConfig('global', { roles: { a: { runner: 'codex', model: 'g', effort: 'high' }, b: { runner: 'claude' } } });
    t.writeConfig('project', { roles: { a: { runner: 'codex', model: 'p' } } });
    const c = load();
    t.eq(c.roles.a, { runner: 'codex', model: 'p' }, 'whole role replaced, not merged key by key');
    t.eq(c.sources, { a: 'project', b: 'global' }, 'sources');
    t.eq(resolve('a').target.options, { model: 'p' }, 'resolved options');
  } },
  { name: 'config-project-runners-rejected', async run(t) {
    const { load, thrown } = await mods(t);
    for (const v of [{}, { gen: { bin: '/x', args: [] } }]) {
      t.writeConfig('project', { runners: v });
      expectErr(t, thrown(load), 'CCP-ROLE-003', [t.configPath('project'), t.configPath('global')], `runners ${JSON.stringify(v)}`);
    }
  } },
  { name: 'config-project-role-uses-global-runner', async run(t) {
    const { resolve } = await mods(t);
    t.writeConfig('global', { runners: { gen: { bin: '/x/gen', args: ['--m', '{model}', ['--s', '{size}'], '{task}'] } } });
    t.writeConfig('project', { roles: { draw: { runner: 'gen', size: '1' } } });
    const p = resolve('draw');
    t.eq(p.target.builtin, false, 'not built-in');
    t.eq(p.target.def, { bin: '/x/gen', args: ['--m', '{model}', ['--s', '{size}'], '{task}'] }, 'definition');
    t.eq(p.target.options, { size: '1' }, 'options');
  } },
  { name: 'config-undefined-role-long-list', async run(t) {
    const { thrown, resolve } = await mods(t);
    const roles = {};
    for (let i = 0; i < 40; i++) roles[`role-number-${String(i).padStart(2, '0')}`] = { runner: 'codex' };
    t.writeConfig('global', { roles });
    const e = thrown(() => resolve('zzz'));
    const list = e.action.split('Defined roles: ')[1];
    t.ok(list.endsWith(', ….'), 'list ends with ", …"', list);
    const names = list.slice(0, -1);
    t.ok(names.replace(/, …\.?$/, '').length <= 200, 'at most 200 characters before the marker', String(names.length));
    t.ok(names.startsWith('role-number-00, role-number-01'), 'names kept whole, in order');
    t.ok(!/role-number-\d?, …/.test(names), 'last name is whole');
    t.writeConfig('global', { roles: { a: { runner: 'codex' }, b: { runner: 'codex' } } });
    t.ok(thrown(() => resolve('zzz')).action.endsWith('Defined roles: a, b.'), 'short list is complete');
  } },
  { name: 'config-global-broken-json', async run(t) {
    const { load, thrown } = await mods(t);
    t.writeConfig('global', '{ not json');
    expectErr(t, thrown(load), 'CCP-ROLE-001', [t.configPath('global'), 'invalid JSON', 'not used in its place'], 'broken global');
    // The parser message quotes the start of the file; a mistakenly stored secret must not reach the envelope.
    const secret = ['sk', 'ant', 'canary-value'].join('-');
    t.writeConfig('global', secret);
    const e = thrown(load);
    t.eq(e.code, 'CCP-ROLE-001', 'a file that starts with a secret-like string is also refused');
    t.ok(!e.message.includes('canary-value') && !e.message.includes('sk-ant'), 'the message does not quote the file content', e.message);
  } },
  { name: 'config-project-top-level-array', async run(t) {
    const { load, thrown } = await mods(t);
    for (const body of ['[]', 'null', '3', '"x"']) {
      t.writeConfig('project', body);
      expectErr(t, thrown(load), 'CCP-ROLE-001', [t.configPath('project'), 'top level is not a JSON object'], body);
    }
  } },
  { name: 'config-global-broken-project-ok', async run(t) {
    const { load, thrown } = await mods(t);
    t.writeConfig('global', '{');
    t.writeConfig('project', { roles: { a: { runner: 'codex' } } });
    const e = thrown(load);
    t.eq(e?.code, 'CCP-ROLE-001', 'the project file does not stand in for the broken global file');
  } },
  { name: 'config-unreadable-file', async run(t) {
    const { load, thrown } = await mods(t);
    const { mkdirSync } = await import('node:fs');
    mkdirSync(t.configPath('global'), { recursive: true });
    expectErr(t, thrown(load), 'CCP-ROLE-001', [t.configPath('global'), 'EISDIR'], 'a directory in place of the file');
  } },
  { name: 'config-unrelated-role-broken', async run(t) {
    const { load, resolve } = await mods(t);
    t.writeConfig('global', { roles: { good: { runner: 'codex' }, bad: 5, worse: { runner: 'nope' } } });
    t.eq(load().sources, { good: 'global', bad: 'global', worse: 'global' }, 'loading checks no role content');
    t.eq(resolve('good').target.runner, 'codex', 'the called role resolves');
  } },
  { name: 'config-reserved-runner-name', async run(t) {
    const { thrown, resolve } = await mods(t);
    const def = { bin: '/x', args: ['{task}'] };
    t.writeConfig('global', { runners: { codex: def, fanout: def, claude: def }, roles: {
      a: { runner: 'codex' }, b: { runner: 'fanout' }, c: { targets: [{ runner: 'claude' }, { runner: 'codex' }] }, d: { runner: 'fanout2' } } });
    for (const r of ['a', 'b', 'c']) expectErr(t, thrown(() => resolve(r)), 'CCP-ROLE-002', ['is reserved'], r);
    expectErr(t, thrown(() => resolve('d')), 'CCP-ROLE-002', ['neither built-in nor declared', t.configPath('global')], 'undeclared');
    t.writeConfig('global', { roles: { b: { runner: 'fanout' } } });
    expectErr(t, thrown(() => resolve('b')), 'CCP-ROLE-002', ['neither built-in nor declared'], 'fanout undeclared');
  } },
  { name: 'config-bad-runner-definition', async run(t) {
    const { thrown, resolve } = await mods(t);
    const bad = { n1: 5, n2: { bin: '', args: [] }, n3: { bin: 'x' }, n4: { bin: 'x', args: 'y' }, n5: { bin: 'x', args: [1] },
      n6: { bin: 'x', args: [['a', 2]] }, n7: { bin: 'x', args: [], env: {} }, n8: { bin: 3, args: [] } };
    t.writeConfig('global', { runners: { ...bad, good: { bin: 'x', args: ['a', ['b', 'c']] } },
      roles: { ...Object.fromEntries(Object.keys(bad).map((n) => [`r-${n}`, { runner: n }])), g: { runner: 'good' } } });
    for (const n of Object.keys(bad)) expectErr(t, thrown(() => resolve(`r-${n}`)), 'CCP-ROLE-002', [`Runner "${n}"`], n);
    t.eq(resolve('g').target.def, { bin: 'x', args: ['a', ['b', 'c']] }, 'valid definition');
  } },
  { name: 'config-home-is-project-root', async run(t) {
    const { m, thrown } = await mods(t);
    t.writeConfig('global', { runners: { gen: { bin: '/x', args: [] } }, roles: { a: { runner: 'codex' } } });
    const c = m.loadRoleConfig({ homeDir: t.sb.home, projectRoot: t.sb.home });
    t.eq(c.sources, { a: 'global' }, 'same file read once, as the global file');
    t.eq(Object.keys(c.runners), ['gen'], 'its runners are not rejected as project runners');
    t.eq(thrown(() => m.loadRoleConfig({ homeDir: t.sb.home, projectRoot: t.sb.home + '/' })), null, 'trailing slash is the same root');
  } },
  { name: 'resolve-targets-invalid', async run(t) {
    const { thrown, resolve } = await mods(t);
    const one = { runner: 'codex' };
    t.writeConfig('global', { roles: {
      nest: { targets: [one, { targets: [] }] }, refs: { targets: ['a', 'b'] }, single: { targets: [one] }, nine: { targets: Array(9).fill(one) },
      eight: { targets: Array(8).fill(one) }, two: { targets: [one, one] }, notarr: { targets: one }, empty: { targets: [] },
      unreg: { targets: [one, { runner: 'ghost' }] }, norunner: { targets: [one, { model: 'x' }] }, numrunner: { targets: [one, { runner: 3 }] },
    } });
    expectErr(t, thrown(() => resolve('nest')), 'CCP-ROLE-002', ['target 2 must be an object with a "runner" string'], 'nested object without runner');
    expectErr(t, thrown(() => resolve('refs')), 'CCP-ROLE-002', ['target 1 must be an object'], 'role references');
    expectErr(t, thrown(() => resolve('single')), 'CCP-ROLE-002', ['2 to 8 targets (got 1)'], 'one target');
    expectErr(t, thrown(() => resolve('nine')), 'CCP-ROLE-002', ['2 to 8 targets (got 9)'], 'nine targets');
    expectErr(t, thrown(() => resolve('notarr')), 'CCP-ROLE-002', ['2 to 8 targets'], 'not an array');
    expectErr(t, thrown(() => resolve('empty')), 'CCP-ROLE-002', ['(got 0)'], 'empty');
    expectErr(t, thrown(() => resolve('unreg')), 'CCP-ROLE-002', ['runner "ghost" is neither'], 'unregistered runner');
    expectErr(t, thrown(() => resolve('norunner')), 'CCP-ROLE-002', ['target 2 must be an object with a "runner" string'], 'no runner');
    expectErr(t, thrown(() => resolve('numrunner')), 'CCP-ROLE-002', ['target 2 must be an object with a "runner" string'], 'numeric runner');
    t.eq(resolve('eight').targets.length, 8, 'eight is allowed');
    t.eq(resolve('two').targets.length, 2, 'two is allowed');
  } },
  { name: 'config-own-property-lookup', async run(t) {
    const { thrown, resolve, load } = await mods(t);
    t.writeConfig('global', { roles: { a: { runner: 'constructor' } } });
    expectErr(t, thrown(() => resolve('constructor')), 'CCP-ROLE-002', ['"constructor" is not defined'], 'role name constructor');
    expectErr(t, thrown(() => resolve('__proto__')), 'CCP-ROLE-002', ['is not defined'], 'role name __proto__');
    expectErr(t, thrown(() => resolve('a')), 'CCP-ROLE-002', ['runner "constructor" is neither'], 'runner constructor');
    t.writeConfig('global', '{"roles":{"__proto__":{"runner":"codex"},"constructor":{"runner":"codex"}}}');
    t.eq(Object.keys(load().roles).sort(), ['__proto__', 'constructor'], 'own keys are kept');
    t.eq(resolve('constructor').target.runner, 'codex', 'a defined role named constructor resolves');
  } },
  { name: 'config-project-role-sandbox-rejected', async run(t) {
    const { thrown, resolve } = await mods(t);
    t.writeConfig('project', { roles: { w: { runner: 'codex', sandbox: 'danger-full-access' }, ok: { runner: 'codex' } } });
    expectErr(t, thrown(() => resolve('w')), 'CCP-ROLE-002', [t.configPath('project'), '"w"', 'sandbox', t.configPath('global')], 'project role');
    t.eq(resolve('ok').target.runner, 'codex', 'a project role without sandbox is fine');
    t.writeConfig('global', { roles: { w: { runner: 'codex', sandbox: 'workspace-write' } } });
    t.writeConfig('project', {});
    t.eq(resolve('w').target.options, { sandbox: 'workspace-write' }, 'the same key in the global file is allowed');
  } },
  { name: 'config-project-target-sandbox-rejected', async run(t) {
    const { thrown, resolve } = await mods(t);
    t.writeConfig('project', { roles: { f: { targets: [{ runner: 'codex' }, { runner: 'claude', sandbox: 'bypassPermissions' }] } } });
    expectErr(t, thrown(() => resolve('f')), 'CCP-ROLE-002', [t.configPath('project'), '"f"', 'target 2', 'sandbox'], 'project target');
    t.writeConfig('project', {});
    t.writeConfig('global', { roles: { f: { targets: [{ runner: 'codex', sandbox: 'read-only' }, { runner: 'claude' }] } } });
    t.eq(resolve('f').targets[0].options, { sandbox: 'read-only' }, 'global fan-out target keeps sandbox');
  } },
  { name: 'config-project-override-drops-sandbox', async run(t) {
    const { resolve } = await mods(t);
    t.writeConfig('global', { roles: { review: { runner: 'codex', sandbox: 'workspace-write' } } });
    t.writeConfig('project', { roles: { review: { runner: 'codex', model: 'm' } } });
    const p = resolve('review');
    t.eq(p.target.options, { model: 'm' }, 'the override carries no permission value');
    t.ok(!JSON.stringify(p).includes('workspace-write'), 'the global value is nowhere in the plan');
  } },
];
