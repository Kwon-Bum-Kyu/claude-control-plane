# Architecture

CCP is built from five principles and one envelope schema. This document covers the principles, the path delegation actually goes through, the boundary between the companion core and adapters, the role layer, the error-code and envelope-validation scheme, job path resolution, hooks and subagents, and the origin of borrowed code. For the exact envelope key list and the full error-code table, see the [Slash commands](./slash-commands.md) and [Troubleshooting](./troubleshooting.md) documents, respectively.

## Principles

### Summary and path only

CCP returns only a short summary and a result-file path to the main session for a delegation result. When the summary exceeds a certain length, it is automatically truncated, preferring a sentence boundary, and the fact that it was truncated is marked in the envelope. The raw response from the CLI used for delegation is never included in the summary. When a result file is kept on disk, its path is returned along with the summary as `result_path`. A Codex foreground run keeps no result file unless the summary was truncated, and in that case `result_path` is `null`. The exact character-count cap and truncation rule are in the response-envelope section of the [Slash commands](./slash-commands.md) document.

### Subagent isolation

All four subagents (`antigravity-rescue`, `codex-rescue`, `role-rescue`, `router`) follow the same four rules: they do not read files directly, they return the envelope left on stdout by a fixed command to the caller verbatim, they do not judge its contents on their own, and they do not retry or substitute another means on failure. The code and prompts call this discipline the subagent isolation principle. The concrete tool permissions and the commands they run are in the 'Delegation path' and 'Subagents' sections below.

### No automatic fallback

Even when delegation fails, CCP does not silently retry with Claude or another CLI. Instead, the `recovery` value and `action` text in the error envelope tell the user what to do next, and the user must explicitly call it again. Hooks follow the same discipline: they only suggest a slash command and do not run it instead. The code and prompts call this discipline the no-automatic-fallback principle. The concrete meaning of each `recovery` value is in the 'Envelope and error-code scheme' section below.

### Hooks recommend only

None of the three hooks run the user's input flow on the user's behalf. They only attach a notice or marker at session start, prompt submission, and subagent termination; they do not run a slash delegation in the user's place. The detailed list is in the 'Hooks' section below.

### One adapter per CLI

Antigravity, Claude, and Codex are each declared by a single adapter file (`adapters/antigravity.mjs`, `adapters/claude.mjs`, `adapters/codex.mjs`). A change that adds a new CLI must end with writing a new adapter file, leaving the shared core files unchanged. The exact boundary between the adapters and the core is in the 'Companion core and adapters' section below.

## Delegation path

`/ccp:antigravity-rescue` and `/ccp:codex-rescue` each run through the like-named subagent (`antigravity-rescue`, `codex-rescue`). Both subagents are declared with `tools:["Bash"]`, `disallowedTools:["mcp__*"]`, `model:haiku`, `background:false`. Each of them runs exactly one fixed command.

- `antigravity-rescue`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/antigravity-companion.mjs" rescue --task "<task>" [--background] [--max-tokens N] [--files <glob>] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]] [--sandbox] [--cwd DIR]`
- `codex-rescue`: `node "${CLAUDE_PLUGIN_ROOT}/scripts/codex-companion.mjs" rescue [--background] [--model NAME] [--effort low|medium|high] [--sandbox MODE] [--cwd DIR] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]] -- "<task>"`

The subagent only returns the envelope this command leaves on stdout to the caller as-is; it does not interpret the content or retry.

Both slash commands instruct the main Claude to invoke the like-named subagent with the Agent tool and to pass the user's original request as its `prompt` as-is, without paraphrasing or summarizing it. The main Claude does not answer the request itself and does not run the companion directly. The subagent treats the task it receives as data to hand to the companion, not as a message addressed to it: even when the task reads like a question or an instruction, it does not answer it, and it puts the task into the task position of the command without shortening or altering it.

Both subagents run this command with the Bash tool's `timeout` parameter set to 600000. When a foreground call carries no user-supplied `--timeout-ms`, they put `--timeout-ms 540000` right after `rescue`, so that a CLI that does not finish in time yields a `CCP-TIMEOUT-001` envelope from the companion before the 600000 ms Bash `timeout` is reached. If Bash reports that the command was moved to the background, they return that notice as-is and do not run the companion again.

`/ccp:role` works the same way: it goes through the `role-rescue` subagent, which runs one command only: `node "${CLAUDE_PLUGIN_ROOT}/scripts/role-companion.mjs" rescue <role> [--timeout-ms N] [--background] [--model NAME] [--cwd DIR] -- "<task>"`. The first word of the prompt the subagent receives is the role name, and everything after it is the task. The subagent does not choose or correct the role name; if the role is not defined, it returns the error envelope the companion prints as-is. The Bash `timeout` of 600000 and the `--timeout-ms 540000` on foreground calls are the same as for the two subagents above, except that `--timeout-ms` goes right after the role name rather than after `rescue`. The structure of the role layer is in the 'Role layer' section below.

CCP has only four subagents in total: the three above plus `router`. `/ccp:antigravity-status`, `/ccp:antigravity-result`, `/ccp:antigravity-setup`, `/ccp:claude-setup`, `/ccp:codex-status`, `/ccp:codex-result`, `/ccp:codex-setup`, `/ccp:role-status`, `/ccp:role-result`, and `/ccp:audit` are not on this list, so their slash commands run the companion script or the audit script directly, without going through a subagent.

The `router` subagent has the same `tools`/`disallowedTools` configuration as the other subagents, but it also explicitly blocks the `Task` tool. The conditions under which the `router-suggest.js` hook hands the decision to this subagent when a user submits a prompt are in the 'Hooks' section below. When delegation is handed to this subagent, it runs only `node "${CLAUDE_PLUGIN_ROOT}/scripts/lib/router-decide.mjs" --prompt "<user prompt verbatim>" [--auto-routing on|off] [--no-auto-route]` and returns the resulting envelope as-is. The decision axes and reasoning are covered by the [Router](./router.md) document.

A companion can also be run directly, without going through a slash command or a subagent. You either give the CLI name as the first argument in the form `node plugins/ccp/scripts/companion.mjs <antigravity|claude|codex> <subcommand> [...args]`, or run a CLI-fixed alias script (`antigravity-companion.mjs`, `codex-companion.mjs`) directly. `companion.mjs` only plays the role of selecting the adapter file (`adapters/<CLI name>.mjs`) matching the CLI name it received as its first argument. Roles run through `role-companion.mjs`, which is explained in the 'Role layer' section below.

## Companion core and adapters

The companion is split into a shared core and a per-CLI adapter. The core is made up of several files.

- `core/paths.mjs`: resolves job paths.
- `core/envelope.mjs`: builds the envelope, self-validates it, and decides the exit code.
- `core/errors.mjs`: merges the shared error catalog with the adapter catalog.
- `core/jobs.mjs`: reads and writes job metadata, and filters it by session scope.
- `core/args.mjs`: parses flags.
- `core/mcp.mjs`: checks the rescue `--mcp` value, compares it with the MCP server list the adapter read, and builds the guidance text.
- `core/orphan.mjs`: decides which `running` jobs can no longer finish and records them `failed`. The `SubagentStop` hook and the status subcommand use the same implementation.
- `core/outcome.mjs`: judges one run of a delegated CLI as a timeout, a run failure, a result-parse failure, or a success, and sets the shape of the failed job record. The foreground and the background use the same implementation.
- `core/runtime.mjs`: handles per-subcommand processing and running background jobs.

The built-in adapters (`adapters/antigravity.mjs`, `adapters/claude.mjs`, `adapters/codex.mjs`) declare values specific to each CLI: supported flags and rejected flags, the function that builds the command line (`buildArgs`), the function that reads CLI output (`parseResult`), the MCP server-list arguments and the functions that read that list and build the fix-up commands (`mcp`), timeouts, the error catalog, the binary-path environment variable, and so on. The core only reads these declared values to coordinate execution, and substitutes a safe default set by the core itself for any value an adapter does not declare. `buildArgs` receives, in addition to values such as the prompt and the model, the job directory of the run (`jobDir`, `null` when a foreground run keeps no job record) and the time limit that actually applies (`timeoutMs`).

The case where this substitution actually takes effect is job_id format validation. Whether it happens depends on whether the adapter declares `validateJobId`. antigravity actually checks the format with a UUID v4 regular expression, but codex does not declare this function, so the core substitutes a pass whenever a value is present. This means codex's job_id has no format validation.

`tests/companion/contract-test.mjs` checks the field composition the built-in adapters must declare on every run. This test fails if the core requires a field an adapter did not declare, or if an adapter adds a field the core does not know about.

The core classifies arguments against the adapter's `supports.flags` declarations and rejects an undeclared flag with `CCP-INVALID-001` before handling the subcommand. The adapter's reject-flag (`rejectFlags`) check runs first, so a flag with dedicated guidance is rejected with that guidance. The core builds the rejection text and the supported-flag list from the declarations, and takes the CLI name only from the adapter's `id`.

When a rescue call is given `--mcp`, the core runs the MCP pre-check once, right after handling `--fallback-claude` and before the authentication check and the foreground/background split. It lists the target CLI's registered servers with the adapter's `mcp.listArgs`, and compares the declared names using only the server names and enabled states that `mcp.parseList` returns. Not registered, disabled, and an unreadable list all stop with the single code `CCP-MCP-001`, and `details.mcp` tells them apart. The commands the user should run are placeholder commands built by the adapter's `mcp.installCommand`, and the core never runs them. Because the raw list output can contain secrets such as authentication headers, it is passed only to `mcp.parseList` and is never left in logs, job directories, or the envelope. The check finishes before any job directory is created, so a call that fails it leaves nothing on disk.

## Role layer

The role layer turns a role name written in `ccp.json` into an adapter and a command line and hands them to the same core `run()`. It does not change the core or the adapter contract. The format of the config files and the role keys are covered by the [Roles](./roles.md) document.

- `scripts/role-companion.mjs`: the public entry point, and the only process that reads a config file. It checks the role name, reads the config, resolves the role, calls the core's `run()`, and turns role errors into error envelopes. It accepts `rescue <role> [flags] -- "<task>"` and `status|result|cancel <job_id>`.
- `scripts/role/config.mjs`: reads and merges the global file (`~/.claude/ccp.json`) and the project file (`<project>/.claude/ccp.json`), and resolves a role.
- `scripts/role/adapters.mjs`: turns a resolved role into a snapshot (JSON) and gets an adapter from a snapshot. A built-in runner loads its adapter file; a declared runner and a role with several targets get a synthesized adapter that passes the core's adapter check unchanged.
- `scripts/role/target.mjs`: an internal entry point. It restores an adapter from `--snapshot <json>` and calls `run()`, and it does not read a config file. The background worker of a declared runner or a multi-target role, and the per-target child processes the aggregator starts, use this entry point.
- `scripts/role/fanout.mjs`: an internal entry point. It is the aggregator of a multi-target role: it runs one `target.mjs` child per target in parallel, collects the child envelopes, and prints them as one line of JSON. The multi-target adapter's `parseResult` merges that output into one envelope.

Only `role-companion.mjs` goes on the Bash allow list; `role/target.mjs` and `role/fanout.mjs` do not. An internal entry point takes a resolved runner definition on its command line and runs it without the global-config checks, so putting it on the allow list would permit calling any executable.

A role is resolved once, when the call is accepted. The background worker of a built-in runner is started as `companion.mjs <runner> task-worker <job_id>`, and the worker of a declared runner or a multi-target role as `role/target.mjs --snapshot <json> task-worker <job_id>`, so a worker runs with the role values of the moment of acceptance and does not read a config file again. `status`, `result`, and `cancel` do not read a config file either. If the `mode` in the job record is the name of a built-in adapter, that adapter is used; if it is `fanout`, the multi-target adapter; otherwise, the declared-runner adapter of that name.

`details.mode` is the runner name (`antigravity`, `claude`, `codex`) for a built-in runner, `runner` for a declared runner, and `fanout` for a multi-target role. `claude`, `runner`, and `fanout` were added to the schema's enumeration, and the table in the [Slash commands](./slash-commands.md) document lists all the values.

## Envelope and error-code scheme

The envelope schema follows JSON Schema draft-2020-12 (https://json-schema.org/draft/2020-12/schema). The schema file is `plugins/ccp/schemas/envelope.schema.json`, and its `$id` value is `https://raw.githubusercontent.com/Kwon-Bum-Kyu/claude-control-plane/main/plugins/ccp/schemas/envelope.schema.json` itself. For which keys the envelope has and which values `details.mode` can take, see the response-envelope section of the [Slash commands](./slash-commands.md) document.

The error-code format is `CCP-<CATEGORY>-<NNN>`. Scanning all the codes, the categories `INVALID`, `JOB`, `TIMEOUT`, `SETUP`, `OAUTH`, `AG`, `CODEX`, `ROUTER`, `COMPACT`, `API`, `AUDIT`, `MCP`, `ROLE`, `RUNNER`, and `CLAUDE` are observed.

The built-in adapters inherit the shared error catalog and then merge it with their own catalog. The merge rule is `{ ...the shared catalog, ...the adapter catalog }`, and when a key overlaps, the adapter's wording always wins. Of the shared catalog, `CCP-MCP-001` (MCP pre-check) is not overridden by any adapter; its `message` and `action` are filled in with state-specific wording at the call site. The role layer's error codes (`CCP-ROLE-*`, `CCP-RUNNER-*`) are merged with the shared catalog by the same rule.

The `recovery` values mean the following. `retry` means retrying the same request as-is may resolve it. `abort` means retrying will not resolve it, so the user must take a different action. `fallback_claude` means giving up on delegating to that CLI and handing it to the main Claude with `--fallback-claude`. `user_action_required` means the user must fix the input or configuration and run it again; currently `router-decide.mjs` uses this value when there is no input. These four values are the valid `recovery` enum the schema defines.

There are a few known deviations. antigravity's `CCP-OAUTH-001` and `CCP-AG-002` use `fallback`, which is outside the schema enum, as the `recovery` value (the valid value is `fallback_claude`). antigravity's `details.mode` also has values outside the schema enum in some execution forms. A background-acceptance response uses `background`, which points to the execution form rather than the CLI name, and a `--fallback-claude` call's response uses `fallback_claude`. `setup`, `preflight`, and `status` responses do not have a `mode` key inside `details` at all. The envelope self-validator has explicitly listed all these deviations as allowed, so it does not treat them as failures. As another deviation, where the two adapters place the error `details` also differs: antigravity nests `details` inside the `error` object, while codex puts `details` at the top level of the envelope. Because the schema has no `additionalProperties` constraint, the validator cannot catch this difference.

Every companion validates the envelope itself right before writing it to stdout. Setting the environment variable `CCP_ENVELOPE_STRICT` to `1` throws an exception on validation failure; if it is not set (the default), only a warning is left on stderr and execution proceeds as-is.

## Job path resolution

The directory where jobs are stored (`JOBS_DIR`) follows a five-step priority order. If the absolute-path environment variable `CCP_JOBS_DIR` is present, everything else is ignored and this value is used. If not, it looks at `CLAUDE_PROJECT_DIR`, and if that is also absent, at `CLAUDE_PROJECT_ROOT`. If neither is present, it uses a hint passed by the caller (for example, the `cwd` the `SubagentStop` hook received over stdin), and if that is also absent, it falls back last to `process.cwd()`. This last value always exists.

`PLUGIN_ROOT` (the physical path where the plugin itself is installed) is independent of this priority order. If the `CLAUDE_PLUGIN_ROOT` environment variable is present, that value is used; otherwise, the directory two levels above the code file is used. Because this directory can disappear when a marketplace-installed plugin is updated, it is not used to compute job paths.

`/ccp:audit` now also uses the same path-resolution order as the companion. Audit reports are stored under `_workspace/_audits/`, a sibling directory of `JOBS_DIR`.

The composition of the artifacts left behind also differs by CLI. antigravity always leaves a job record even when run in the foreground: `meta.json`, `agy.log`, and `result.md` are created under `_workspace/_jobs/<uuid>/`. The Claude runner, declared runners, and multi-target roles also leave `meta.json` and `result.md` under `_workspace/_jobs/<uuid>/` when run in the foreground, as antigravity does. codex leaves `meta.json` and `result.txt` under `_workspace/_jobs/<uuid>/` only when run in the background. When run in the background, both CLIs additionally create `stdout.log` and `stderr.log` in the same directory. codex's foreground run leaves no record in principle, but as an exception, when the summary is truncated, a temporary directory is created with only `result.txt` and no `meta.json`. This directory has no owner managing its lifetime, so it is a known limitation that it keeps accumulating.

When the CLI run has finished and the companion or the worker has written the result, the job record (`meta.json`) keeps `exit_code` and `duration_ms` for an antigravity foreground run and for a background run of either CLI. Cancelled jobs and jobs finalized as orphans are not covered. A failure also records `error.code` and `error.stderr_head`, and when the CLI could not be run or its output exceeded 256 MiB (stdout and stderr combined), `error.spawn_code` is recorded as well.

Job artifact paths are exposed by all the built-in adapters as absolute paths relative to `JOBS_DIR` (`pathStyle:'absolute'`). A branch that exposes them as repository-relative paths (`'repo-relative'`) also remains in the code, but it is an unused path, since no adapter currently declares it.

## Hooks

CCP registers three hooks: `router-suggest.js` for `UserPromptSubmit`, `rescue-finalize.js` for `SubagentStop`, and `boot-check.js` for `SessionStart`. Claude Code provides its own context-usage warning, so CCP does not ship a separate hook for it.

- `boot-check.js` (`SessionStart`): pre-checks the Node.js version and, using the adapter declarations, the version and authentication of each installed CLI. It says nothing about a CLI that is not installed, and gives a one-line setup command notice (`/ccp:antigravity-setup`, `/ccp:claude-setup`, `/ccp:codex-setup`) only when no supported CLI is installed. Each CLI's version check is capped at 5 seconds (one that runs over is treated as not verified and produces no notice), and the whole hook is limited to the 15-second `timeout` in `hooks.json`, so if all three CLIs fail to respond, the 5-second waits can run into that limit and cut the check short. Adding an adapter file makes it a check target without changing the hook. codex authentication can only be known by running its check command, so it is not checked at session start; setup and rescue check it. claude is taken as signed in when either the `ANTHROPIC_API_KEY` environment variable or the Claude config directory (`CLAUDE_CONFIG_DIR`, default `~/.claude`) exists, and no check command is run. If it finds a problem, it only shows a notice; if there is no problem, it does nothing. This check does not block session start.
- `router-suggest.js` (`UserPromptSubmit`): injects the routing decision as a `[CCP-ROUTER-001]` suggestion. If `auto_routing` is on and the session is judged canonical, or if the decision is `claude` in the first place, it injects nothing. In the former case, it hands that decision to the `router` subagent. It appends a `[CCP-META-WARN]` notice to a prompt suspected of headless automation.
- `rescue-finalize.js` (`SubagentStop`): finds jobs still in the `running` state that can no longer finish, marks them `failed`, and records `CCP-TIMEOUT-001`. A job that records the pid of the process that owns it is finalized once that process has exited, and is left alone for as long as the process is alive. A background job records its worker's pid, and an antigravity foreground job records the pid of the companion process waiting on the CLI. A job without a pid (a record written before pids were recorded) is finalized once its own timeout plus a 5-minute grace period has passed since it started; for example, a foreground call made through a slash command has a 540000 ms timeout, so that is 14 minutes. Finalizing changes only the state keys the record already has (`state`, `status`). The decision and the write live in `core/orphan.mjs`, and the status subcommand finalizes the one job it looks up by the same rule before reporting it. If the hook cannot load this module, it changes no record.

All three hooks fail quietly. If stdin is not JSON or an exception occurs during processing, they write an empty object to stdout and exit as-is, so the user's input flow is not blocked.

## Subagents

CCP has only four subagents: `antigravity-rescue`, `codex-rescue`, `role-rescue`, `router`. All four are `tools:["Bash"]`, `model:haiku`, `background:false`, and include `mcp__*` in `disallowedTools`. `router` additionally, explicitly blocks the `Task` tool as well.

The four subagents each run only the single command written in the Delegation path section, and follow the four rules described in 'Subagent isolation' in the Principles section.

## Borrowed code

CCP borrows code from two open-source projects.

All 5 files borrowed under Apache-2.0 come from openai/codex-plugin-cc (upstream commit `8e873d6f40511aa7d8081623d0b66804b7301de6`, release/v1.0.4), and each file has a comment at the top declaring its origin.

| File | Upstream | License |
|------|------|---------|
| `plugins/ccp/scripts/core/args.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/args.mjs` | Apache-2.0 |
| `plugins/ccp/scripts/core/jobs.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/state.mjs`, `tracked-jobs.mjs` | Apache-2.0 |
| `plugins/ccp/scripts/core/process.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/process.mjs` | Apache-2.0 |
| `plugins/ccp/scripts/core/runtime.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/job-control.mjs` | Apache-2.0 |
| `plugins/ccp/scripts/adapters/codex.mjs` | codex-plugin-cc `plugins/codex/scripts/lib/args.mjs` (only the `buildArgs` function) | Apache-2.0 |
| `plugins/ccp/scripts/adapters/antigravity.mjs` | None (CCP's own code) | Not applicable |
| `plugins/ccp/scripts/adapters/claude.mjs` | None (CCP's own code) | Not applicable |
| `plugins/ccp/scripts/harness-audit.js` | Port of everything-claude-code's `harness-audit.js` | MIT |
| `plugins/ccp/scripts/lib/magic-keywords.mjs` | oh-my-claudecode | MIT |

The `LICENSES/` directory contains the 4 upstream license originals (`codex-plugin-cc-Apache-2.0.txt`, `codex-plugin-cc-NOTICE.txt`, `everything-claude-code-MIT.txt`, `oh-my-claudecode-MIT.txt`). For the license terms and the original attribution paragraph text, see the repository's `LICENSE` file and the [CONTRIBUTING](../../CONTRIBUTING.md) document.

## Next

- [README](../../README.en.md)
- [Getting started](./getting-started.md)
- [Slash commands](./slash-commands.md)
- [Roles](./roles.md)
- [Router](./router.md)
- [Troubleshooting](./troubleshooting.md)
