# Troubleshooting

This document summarizes the error codes and hook notices you encounter while using CCP, and what the setup command checks.

## Error codes

Every error is shown as the `error.code` value in the JSON envelope. A failed call does not return `result_path`. Check `stderr_head` or `stdout_head` inside `details` (present depending on the code), or the log files in the job directory (`_workspace/_jobs/<job_id>/`). Which field and log to check differs by code, and is written in the "Next action" column of the table below. For the error-code format, the catalog-merge rule, and details of the envelope structure, see [Architecture](./architecture.md).

| Code | CLI | Cause | Next action | recovery |
|------|----------|------|-----------|----------|
| CCP-INVALID-001 | Shared | Argument parsing failed. A flag the CLI does not declare, an unsupported flag, or a `--cwd` directory that does not exist is also rejected with this code. For an undeclared flag, its name is in `details.unsupported_flag` (`error.details.unsupported_flag` for antigravity). See [Slash commands](./slash-commands.md) for which flag is rejected on which CLI | Check the supported-flag list in `action` and the usage, then retry | abort |
| CCP-JOB-001 | Shared | The specified job_id could not be found. codex also handles corrupted job metadata with this code (it does not use CCP-JOB-003) | Double-check the job_id | abort |
| CCP-JOB-002 | Shared | The job has not finished yet. codex represents both queued and running states with this single code | Check the status with the status command, then retry | retry |
| CCP-JOB-003 | antigravity, claude, roles | The job metadata is corrupted. When looking up a role job (`/ccp:role-status`, `/ccp:role-result`), this code is also returned if the runner type recorded in the job cannot be read (codex handles corrupted metadata with CCP-JOB-001) | Delete the job directory and create a new job | abort |
| CCP-JOB-004 | Shared | The result file is missing. codex represents every not-completed state (failure, cancellation, and so on) with this code | Call rescue again | abort |
| CCP-JOB-409 | codex | Cannot cancel in the current state (antigravity has no cancel subcommand, so it never reaches this code) | Check the job status and retry | abort |
| CCP-TIMEOUT-001 | Shared | The CLI response did not finish in time. A CLI run ends with this code only when it exceeds its time limit; a CLI that receives a termination signal before the limit for another reason is reported with a run-failure code. The hook that detects subagent termination, or a status lookup, may also mark a job `failed` with this code when the process that owns it (the worker for a background job, the companion for an antigravity foreground job) has exited while the job was still `running`, or when a job without a pid is still `running` past its own timeout plus a grace period | Retry, or run asynchronously with `--background` | retry |
| CCP-SETUP-002 | Shared | The Node.js major version is below the requirement | Install or upgrade Node.js and run again. See [Getting started](./getting-started.md) for the exact minimum version | abort |
| CCP-MCP-001 | Shared | An MCP server named with `--mcp` on a rescue call is not registered in the target CLI, is registered but disabled, or the registered list could not be read. `missing`, `disabled`, or `list_error` under `details.mcp` (`error.details.mcp` for antigravity) tells which | Run the register command (`mcp add`) or enable command (`mcp enable`) given in `action` yourself, then make the same rescue call again. Replace the placeholders in the register command with the server's launch command. If the list could not be read, run the list command given in `action` yourself to check, or call again without `--mcp` | abort |
| CCP-SETUP-001 | antigravity | agy is not installed, or its version is below the minimum requirement | Install with `curl -fsSL https://antigravity.google/cli/install.sh \| bash` or upgrade with `agy update`, confirm `~/.local/bin` is in PATH, then run `/ccp:antigravity-setup` again | abort |
| CCP-OAUTH-001 | antigravity | antigravity authentication is missing or invalid | Authenticate by running `agy` interactively once, or switch to `/ccp:antigravity-rescue --fallback-claude "<original task>"`. See [Getting started](./getting-started.md) for the authentication-related environment variables | fallback |
| CCP-AG-001 | antigravity | The antigravity CLI run failed (the default classification for other failures). A CLI that could not be run (no execute permission, path not found) and CLI output over 256 MiB (stdout and stderr combined) also get this code. For a background job, the cause is kept in `error.spawn_code` of the record | Check `agy.log` in the job directory (the job_id is in the error details), or retry with the main Claude agent | retry |
| CCP-AG-002 | antigravity | The antigravity free-tier quota was exceeded | Retry later, or use `--fallback-claude` | fallback |
| CCP-API-001 | Currently does not occur | Declared in the catalog to mean the Claude Code version is below CCP's requirement, but no code actually checks this condition | Not applicable | abort |
| CCP-SETUP-101 | codex | The Codex CLI is not installed | Install with `brew install codex` or `npm install -g @openai/codex` and run again | abort |
| CCP-SETUP-102 | codex | The Codex CLI version is below the minimum requirement | Upgrade the Codex CLI and run again. See [Getting started](./getting-started.md) for the exact minimum version | abort |
| CCP-OAUTH-101 | codex | Codex authentication is required. codex actually checks the authentication state on every rescue call | Run `codex login`, or use `--fallback-claude` | fallback_claude |
| CCP-CODEX-001 | codex | The Codex CLI run failed. Every non-timeout failure is classified under this single code. A CLI that could not be run (no execute permission, path not found) and CLI output over 256 MiB (stdout and stderr combined) also get this code. For a background job, the cause is kept in `error.spawn_code` of the record | For a background job, check `stderr.log` in the job directory; otherwise, retry from Claude | retry |
| CCP-CODEX-002 | codex | No valid JSONL event was found in the Codex response. The foreground and the background behave the same: a background job is recorded `failed` (`exit_code` 0) and `/ccp:codex-result` returns CCP-JOB-004 | Check `details.stdout_head` (the first 200 characters), then retry or handle it in Claude. A background job does not keep `stdout_head`, so run it again in the foreground | retry |
| CCP-ROLE-001 | Role (`/ccp:role`) | A role config file (`~/.claude/ccp.json` or the project's `.claude/ccp.json`) could not be read: a read failure, a JSON error, or a top level that is not an object. No CLI ran | Fix or delete the file named in `message` and rerun. The other file is not used in its place. See [Role configuration](./roles.md) for the format | user_action_required |
| CCP-ROLE-002 | Role (`/ccp:role`) | The role call or definition is invalid: a missing or invalid role name, an undefined role, an unknown top-level key or role key, a wrong value type, an undeclared or reserved runner name, a `sandbox` key in a project-file role, or a placeholder with no value in a declared runner template | Fix the file and key `message` points to. For an undefined role, check the two config file paths and the list of defined roles in `action`. Move a project-file role's `sandbox` to a role in the global file | user_action_required |
| CCP-ROLE-003 | Role (`/ccp:role`) | The project config file has `runners`, and it is rejected even when empty. `runners` are read only from the global file | Move the declarations to `~/.claude/ccp.json`. Project roles can use runners declared there | user_action_required |
| CCP-ROLE-004 | Role (multiple targets) | Every target of a multi-target role failed. If only some fail, the result comes back as a success envelope, not this code | Look at each target's error code and `recovery` in `details.targets` and rerun the targets you need | user_action_required |
| CCP-ROLE-005 | Role (multiple targets) | The multi-target result could not be read: the aggregator exited abnormally, its output could not be parsed, or the whole time limit is shorter than 15000 ms | Retry. If `--timeout-ms` is below 15000, raise it | retry |
| CCP-RUNNER-001 | Declared runner | The declared runner's CLI exited with a non-zero code | Check `details.stderr_head`, or run the CLI by hand with the same arguments | retry |
| CCP-RUNNER-002 | Declared runner | The declared runner's CLI could not be started (`ENOENT`, `EACCES`) | Check that `bin` in the global file is an absolute path or a command on PATH and is executable | user_action_required |
| CCP-CLAUDE-001 | claude | The claude CLI failed to run. Failures not classified under another code, and other API errors, belong here | Check `details.stderr_head` and retry | retry |
| CCP-CLAUDE-002 | claude | The claude CLI JSON output could not be read: standard output is not JSON or has a different shape | Check `details.stdout_head` and retry | retry |
| CCP-CLAUDE-003 | claude | The selected claude model is not available | Change the role's `model` or `--model` to another model (for example `haiku`, `sonnet`, or `opus`) | user_action_required |
| CCP-CLAUDE-004 | claude | The claude CLI (`claude`) is not installed | Install Claude Code, make sure `claude` is on PATH, then run `/ccp:claude-setup` | user_action_required |
| CCP-CLAUDE-005 | claude | The claude CLI is older than the version this plugin requires (2.0.0 or later), or does not recognize a flag | Update Claude Code, then run `/ccp:claude-setup` | user_action_required |
| CCP-CLAUDE-006 | claude | claude authentication is missing or invalid | Run `claude auth login` or set `ANTHROPIC_API_KEY`, then run `/ccp:claude-setup` | user_action_required |
| CCP-CLAUDE-007 | claude | The claude usage limit has been reached. It is the same subscription limit as the main session | Wait for the limit to reset, or use a role with another runner | user_action_required |
| CCP-AG-003 | antigravity | antigravity does not recognize the model name given with `--model` or the role's `model`. Some names shown by `agy models` are also rejected at run time | Check the model name with `agy models` and fix `--model` or the role's `model`. The job record of the rejected call (`details.error.stderr_head`) lists the names the run accepts | user_action_required |
| CCP-AUDIT-001 | Audit (`/ccp:audit`) | There is no job data to audit | Adjust the `--since` range and retry | abort |
| CCP-AUDIT-002 | Audit (`/ccp:audit`) | Running the audit script failed (including a failure to write the report) | Retry later, or check the log | retry |
| CCP-INVALID-001 | Router (`router-decide.mjs`) | Ran without `--prompt` and without `prompt` on standard input (exit code 2) | Give `--prompt "<text>"`, or pass `{"prompt":"..."}` over standard input | user_action_required |
| CCP-ROUTER-001 | Router (`router-decide.mjs`) | An exception occurred during routing classification (exit code 3) | Do not rely on auto-routing; delegate directly with the slash command | abort |

## Hook notices

The following markers are notices that hooks and the router attach directly to text. Among these, CCP-ROUTER-001 is also used by `router-decide.mjs` as a JSON error code; for that case, see the error-code table above. For the details of the decision logic and conditions, see [Router](./router.md).

- CCP-ROUTER-001: a marker that only suggests the routing decision may be inefficient.
- CCP-ROUTER-002: a marker prepended to the summary of a result the router auto-delegated.
- CCP-META-WARN: a warning marker appended to a prompt suspected of headless automation.

## What setup checks

`/ccp:antigravity-setup` and `/ccp:codex-setup` check in the following order.

1. Checks the Node.js major version. If it is under 20, it stops with CCP-SETUP-002; it only looks at the major version, not the patch version (20.19, 22.7, and so on).
2. Checks the CLI's installation and version. If it falls short, antigravity stops with CCP-SETUP-001; codex stops with CCP-SETUP-101 if not installed, or CCP-SETUP-102 if the version falls short.
3. Checks authentication with an actual call. If there is no response within 60000ms for antigravity or 30000ms for codex, it is treated as a timeout.

The version check in step 2 is treated as not installed when it does not finish within the same time as the authentication check (60000ms for antigravity, 30000ms for codex). See Known limitations below.

The authentication setup checks and the authentication right before a rescue call are checked differently. antigravity only cheaply checks, on every rescue call, whether credentials exist; only setup verifies authentication with an actual CLI call. codex performs a call that actually checks the authentication state on every rescue call.

For the CLI installation and authentication commands themselves, see [Getting started](./getting-started.md).

`/ccp:claude-setup` is the command to run before using the claude runner. It checks, in order, the Node.js major version, `claude --version` (not installed is CCP-CLAUDE-004, below 2.0.0 is CCP-CLAUDE-005), a sign-in signal (`ANTHROPIC_API_KEY` or the Claude config directory), and the exit code of `claude auth status`. If there is no sign-in signal or the exit code is not 0, it is CCP-CLAUDE-006. The output of `auth status` is not copied into the envelope or job files. The session-start check hook also checks an installed claude and points to this command when there is a problem.

## FAQ

- **What happens if I give `--write` to antigravity?** antigravity has declared `--write` as an unsupported flag, so it is always rejected with CCP-INVALID-001 regardless of the value. codex does not declare `--write`, so it is rejected with CCP-INVALID-001 as an undeclared flag.
- **Why is `--effort` rejected when given to antigravity?** antigravity has registered `--effort` as an unsupported flag, so it is always rejected with CCP-INVALID-001 regardless of the value. codex actually reflects this value in its CLI call.
- **`result_path` came back as null.** During a codex foreground rescue, when the summary is not truncated, no job record is left, so `result_path` is null. antigravity always leaves a job record even in the foreground, so the value is filled in.
- **What is the default timeout?** Without `--timeout-ms`, a foreground call made through a slash command uses 540000ms. The subagent adds it, so even when the CLI does not finish, the companion returns `CCP-TIMEOUT-001` before the 600000 ms Bash `timeout` the subagent sets. The background worker uses the adapter's `timeouts.background`, and a foreground run of the companion invoked directly uses `timeouts.foreground`. Both CLIs currently declare 600000ms for both. See [Slash commands](./slash-commands.md) for the exact default.
- **A foreground rescue returned a 'moved to the background' notice instead of an envelope.** A foreground call can return an envelope only within the 600000 ms Bash `timeout` the subagent sets. If you passed a `--timeout-ms` above 540000, or lowered the Bash tool's maximum time limit (10 minutes) with the `BASH_MAX_TIMEOUT_MS` environment variable, the command can move to the background before the companion answers, and the work can stop when the subagent finishes. The subagent then returns that notice as-is and does not run the command again. Run long tasks with `--background` and fetch the result with the status and result commands.
- **The audit (`/ccp:audit`) score is lower than expected.** An environment installed from the marketplace may not have a `LICENSES/` directory, which can lower the borrowed-code documentation score. This is a difference due to the installation method, not a code defect.

## Known limitations

- When the version check in setup or preflight exceeds its time limit (60000ms for antigravity, 30000ms for codex), you get a not-installed or outdated-version code (CCP-SETUP-001, CCP-SETUP-101) instead of a timeout. The `--background` advice that goes with CCP-TIMEOUT-001 does not fit setup, so it points to the existing codes.
- When codex is not installed, rescue returns CCP-OAUTH-101 rather than CCP-SETUP-101, because the authentication check that runs with the same binary before rescue fails first. Run `/ccp:codex-setup` to check whether it is installed.
- When the CLI binary cannot be found during a rescue (ENOENT), you get a run-failure code (CCP-AG-001, CCP-CODEX-001) instead of a not-installed code. For a background job, `error.spawn_code` in the record is `ENOENT`.

## Reporting a bug

If this document does not resolve it, file an issue in the repository's issue tracker. See [CONTRIBUTING.md](../../CONTRIBUTING.md) for how to write an issue and the list of labels that actually exist. When filing, including the command you ran, the error code you received, and the job_id (if any) helps narrow down the cause faster.

## Next

- [Getting started](./getting-started.md)
- [Slash commands](./slash-commands.md)
- [Router](./router.md)
- [Architecture](./architecture.md)
- [README](../../README.en.md)

