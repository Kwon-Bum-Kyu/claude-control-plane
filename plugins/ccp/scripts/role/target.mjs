// Role layer internal entry point: node role/target.mjs --snapshot <json> <subcommand> [args...]
// Called by the core's background dispatch (the worker) and by the multi-target aggregator.
// It never reads a config file: the snapshot taken when the call was accepted is all it knows.
import { fileURLToPath } from 'node:url';
import { run } from '../core/runtime.mjs';
import { adapterForSnapshot } from './adapters.mjs';

const argv = process.argv.slice(2);
if (argv[0] !== '--snapshot' || argv.length < 3) {
  process.stderr.write('target.mjs: usage: --snapshot <json> <subcommand> ...\n');
  process.exit(64);
}
let snap;
try { snap = JSON.parse(argv[1]); } catch {
  process.stderr.write('target.mjs: --snapshot is not valid JSON\n');
  process.exit(64);
}
const [sub, ...rest] = argv.slice(2);
const adapter = await adapterForSnapshot(snap);
run(adapter, [sub, ...(sub === 'rescue' ? snap.flags : []), ...rest], {
  entryScriptPath: fileURLToPath(import.meta.url),
  workerArgsPrefix: ['--snapshot', argv[1]],
});
