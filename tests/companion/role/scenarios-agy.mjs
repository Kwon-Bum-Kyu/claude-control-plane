// antigravity adapter: --model forwarding and invalid-model classification.

const lastTwo = (argv) => argv.slice(-2);

export const scenarios = [
  {
    name: 'agy-model-before-p',
    async run(t) {
      t.install('agy');
      const withModel = t.runCompanion(['antigravity', 'rescue', '--model', 'm1', '--', 'hello']);
      t.eq(withModel.status, 0, 'rescue with --model succeeds');
      const [call] = t.taskCalls('agy');
      t.ok(call, 'agy was called');
      const argv = call?.argv ?? [];
      const mi = argv.indexOf('--model');
      t.ok(mi >= 0 && argv[mi + 1] === 'm1', '--model m1 is passed');
      t.eq(argv.indexOf('-p'), argv.length - 2, '-p is the second-to-last element');
      t.ok(mi < argv.indexOf('-p'), '--model comes before -p');
      t.ok(lastTwo(argv)[1].startsWith('hello'), 'the prompt is the last element');

      const withoutModel = t.runCompanion(['antigravity', 'rescue', '--', 'hello']);
      t.eq(withoutModel.status, 0, 'rescue without --model succeeds');
      const argv2 = t.taskCalls('agy')[1]?.argv ?? [];
      t.ok(!argv2.includes('--model'), 'no --model when none is given');
      t.eq(argv2.slice(argv2.indexOf('--dangerously-skip-permissions')).length, 3, 'tail is skip-permissions, -p, prompt');
    },
  },
  {
    name: 'agy-invalid-model',
    async run(t) {
      t.install('agy');
      const r = t.runCompanion(['antigravity', 'rescue', '--model', 'nope', '--', 'hello'], { env: { ROLE_STUB_MODE_AGY: 'badmodel' } });
      t.ok(r.status !== 0, 'exit code is non-zero');
      t.eq(r.env?.error?.code, 'CCP-AG-003', 'classified as CCP-AG-003');
      t.eq(r.env?.error?.recovery, 'user_action_required', 'recovery is user_action_required');
    },
  },
  {
    name: 'agy-invalid-model-wins-over-quota-and-login',
    async run(t) {
      t.install('agy');
      const r = t.runCompanion(['antigravity', 'rescue', '--model', 'nope', '--', 'hello'], { env: { ROLE_STUB_MODE_AGY: 'badmodel-mixed' } });
      t.ok(r.status !== 0, 'exit code is non-zero');
      t.eq(r.env?.error?.code, 'CCP-AG-003', 'a model list that mentions rate limit and login is still a model rejection');
    },
  },
];
