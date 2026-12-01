# Role configuration

This document explains how to define roles in `ccp.json` and call them with `/ccp:role`. It covers the config file format and merge rules, runners and role keys, multiple targets, the claude runner, image roles, security rules, error codes, and limitations.

## Overview

A role is a named setting that bundles a runner (a CLI), a model, and run options. You call `/ccp:role <role> <task>` with just the role name, and the config file decides which CLI and model do the work. The delegation structure is the same as `/ccp:codex-rescue`. A subagent (`role-rescue`) runs `role-companion.mjs` once, and only one envelope, with a summary of at most 500 characters and the result file path, returns to the main session. On failure it neither retries automatically nor hands the work to Claude. You read the `error.recovery` value and choose the next step.

There are two kinds of runners.

- Built-in runners: `antigravity`, `claude`, `codex`. These are the CLIs that have an adapter file, and the name is the same as the file name in `plugins/ccp/scripts/adapters/`. The antigravity CLI command is `agy`, but the runner name is `antigravity`.
- Declared runners: CLIs you attach without writing code, by listing an executable and an argument template under `runners` in the global config file.

The steps for first use are as follows.

1. Create `~/.claude/ccp.json` in your home directory. Full examples are in [Config files](#config-files).
2. Check that you are signed in to the CLIs you use. For the claude runner, check with `/ccp:claude-setup`.
3. Call a role.

```
/ccp:role review Find the missing error handling in the token validation logic of src/auth.ts
/ccp:role review Review this whole change --background
/ccp:role brainstorm Compare three cache invalidation strategies
```

The role name is the first word after the command, and everything after it is the task. The flags you can use on a call are `--background`, `--model NAME`, `--cwd DIR`, and `--timeout-ms N`, written after the task.

The result comes back as an envelope. `summary` holds the summary, and `result_path` holds the path of the file with the full response. Read that file only when you need the full response. A call with `--background` returns a `job_id` right away; check progress with `/ccp:role-status <job_id>` and get the result with `/ccp:role-result <job_id>`. See [Lookup and cancel](#lookup-and-cancel) for details.

Related documents are [Slash commands](./slash-commands.md), [Architecture](./architecture.md), and [Troubleshooting](./troubleshooting.md).

## Config files

Config is read from two places.

| Location | Path | Purpose |
|---|---|---|
| Global | `~/.claude/ccp.json` | Roles and runner declarations that apply to every project |
| Project | `<project root>/.claude/ccp.json` | Roles used only in that project |

- The project root is the environment variable `CLAUDE_PROJECT_DIR`, then `CLAUDE_PROJECT_ROOT`, and if neither is set, the current working directory of the companion process. The home directory is the value Node.js `os.homedir()` returns. When you run from the home directory, the two paths are the same file, so that file is read once, as the global file.
- The paths above are for POSIX (macOS, Linux). Whether config files are read from a Windows home path has not been verified.
- It is not an error if both files are missing. The role you called is then not defined, so you get `CCP-ROLE-002`.
- If a file cannot be read or parsed as JSON, the call stops with `CCP-ROLE-001` and no CLI runs. The other file is not used in its place.
- Config is read on every role call (`rescue`). Lookups (`status`, `result`, `cancel`) do not read config.
- The only top-level keys are `runners` and `roles`, and both must be objects. Any other key gives `CCP-ROLE-002`. Role and runner names start with a lowercase letter and consist of lowercase letters, digits, `-`, and `_`.

Below is a full example of the global file. The model names are placeholders, so replace them with names that actually work in the CLIs you use. For antigravity models, check with `agy models`.

```json
{
  "runners": {
    "gen": {
      "bin": "/usr/local/bin/my-image-cli",
      "args": ["--model", "{model}", ["--size", "{size}"], "--out", "{job_dir}", "{task}"]
    }
  },
  "roles": {
    "research": { "runner": "antigravity", "model": "my-agy-model" },
    "coding": { "runner": "codex", "model": "my-codex-model", "effort": "high", "sandbox": "workspace-write" },
    "review": { "runner": "claude", "model": "haiku" },
    "image": { "runner": "antigravity" },
    "draw": { "runner": "gen", "model": "my-gen-model", "size": "1024x1024", "timeout_ms": 300000 },
    "brainstorm": {
      "targets": [
        { "runner": "claude", "model": "haiku" },
        { "runner": "antigravity", "model": "my-agy-model" }
      ]
    }
  }
}
```

Below is a full example of the project file. A project file cannot have `runners`, and a role in it cannot have a `sandbox` key (see [Security](#security)). Runners declared in the global file can be used by project roles.

```json
{
  "roles": {
    "review": { "runner": "claude", "model": "sonnet" },
    "summarize-docs": { "runner": "antigravity", "model": "my-agy-model", "max_tokens": 2000 },
    "sketch": { "runner": "gen", "model": "my-gen-model", "size": "512x512" }
  }
}
```

## Merge rules

- `roles` are merged by role name. If the global and project files have a role with the same name, the project definition replaces the whole global definition. Keys are not mixed, so a key you did not write in the project role does not apply even if the global definition has it.
- In the examples above, the project `review` replaces the global `review`, so its model becomes `sonnet`. A project role cannot have `sandbox`, so even if the global role had `sandbox`, the overriding role does not inherit it and runs with the runner's default permissions.
- `runners` are read only from the global file. If the project file has a `runners` key, even an empty object, it is rejected with `CCP-ROLE-003`. A declared runner can point to an arbitrary executable and runs through the single `role-companion.mjs *` allow-list pattern, so this rule keeps a config file inside a repository from choosing executables.
- A project role may use a runner declared in the global file by name.

## Runners

### Built-in runners

Write `antigravity`, `claude`, or `codex` as `runner`. A built-in runner runs the same way as when you call its slash command directly, and the role's keys become flags of that CLI (see [Role keys](#role-keys)). The `args` key, which would pass arbitrary raw arguments to a built-in runner, is not supported and is rejected with `CCP-ROLE-002`. If you need raw arguments, express them with a declared runner.

### Declared runners

Declare one by name under `runners` in the global file.

```json
"gen": {
  "bin": "/usr/local/bin/my-image-cli",
  "args": ["--model", "{model}", ["--size", "{size}"], "--out", "{job_dir}", "{task}"]
}
```

- `bin` is a non-empty string: an absolute path or a command name on PATH.
- `args` is a list of strings or string arrays. A key other than these two gives `CCP-ROLE-002`.
- `{name}` inside a string is replaced with a value at call time. If a plain string item has a placeholder with no value, the call is rejected with `CCP-ROLE-002` before any CLI runs.
- An array item is an optional group. If any placeholder in the group has no value, the whole group is left out of the arguments. In the example above, if the role has no `size`, `--size` and its value are dropped together.
- "No value" means undefined, `null`, or an empty string.
- A declared runner's name cannot be the same as a built-in runner name or `fanout`. If it is, you get `CCP-ROLE-002`.

The variables you can use are as follows.

| Variable | Value |
|---|---|
| `{task}` | The original task text of the call |
| `{job_dir}` | The absolute path of this call's job directory. The result file `result.md` is created in the same directory |
| `{model}` | The role's `model`, or the `--model` value from the command line |
| `{cwd}` | The working directory |
| `{timeout_ms}` | The time limit actually applied, in milliseconds |
| Any other name | The remaining string and number keys written in the role. `{size}` in the example above is one |

If `args` has no `{task}`, the task is not passed to the runner. The runner's standard output becomes the result body, and what it writes to standard output carries through to the summary and the result file. If the runner exits with a non-zero code, you get `CCP-RUNNER-001`; if the executable cannot be started, `CCP-RUNNER-002`. The runner does not report token counts, so the token values in the envelope are estimates (`estimated: true`).

## Role keys

A role's keys become flags of the built-in runner. A key name is the flag name with `-` replaced by `_`, and all keys must be snake_case. A value of the wrong type gives `CCP-ROLE-002`.

| Key | Type | codex | antigravity | claude |
|---|---|:---:|:---:|:---:|
| `model` | string | yes | yes | yes |
| `effort` | string | yes | no | no |
| `sandbox` | string for codex, bool for antigravity, permission-mode string for claude | yes | yes | yes |
| `max_tokens` | integer, 0 or more | no | yes | no |
| `timeout_ms` | integer, 0 or more | yes | yes | yes |
| `cwd` | string | yes | yes | yes |
| `mcp` | string (server names separated by commas) | yes | yes | no |

- Using a key that is not in the table, or one marked "no", in a built-in runner role gives `CCP-ROLE-002`, and `action` lists the keys that runner accepts. In a declared runner, string and number keys other than `model`, `timeout_ms`, and `cwd` become template variables.
- A bool key adds the flag when `true` and does not add it when `false`.
- `timeout_ms` is held between 5000 and 3600000. A value outside the range is changed to the nearest limit.
- With `mcp`, the CLI's registered MCP server list is checked on every call, and an unregistered or disabled server gives `CCP-MCP-001`.
- `task`, `job_id`, `background`, `fallback_claude`, `args`, and `job_dir` cannot be used in a role. Give the task and `--background` on the command line; `fallback_claude` is decided by the main agent, not by a role.
- A role in the project file cannot have `sandbox` (see [Security](#security)).

A value given on the command line wins over the role's value. Giving `--model`, as in `/ccp:role review <task> --model sonnet`, replaces the role's `model`, and `--cwd` and `--timeout-ms` work the same way. Conversely, a bool value you wrote as `true` in the role cannot be turned off on the command line.

When you call `/ccp:role` in the foreground, the `role-rescue` subagent adds `--timeout-ms 540000` (if you give `--timeout-ms`, it uses your value). Because the command line wins, the role's `timeout_ms` is overridden by 540000 in this case. To use the role's `timeout_ms` as written, call with `--background` or run `role-companion.mjs` directly. A foreground call run directly uses 600000 when there is no `--timeout-ms`.

## Multiple targets

If you write `targets` in a role instead of `runner`, one task is given to several targets at the same time.

```json
"brainstorm": {
  "targets": [
    { "runner": "claude", "model": "haiku" },
    { "runner": "antigravity", "model": "my-agy-model" }
  ]
}
```

- There are 2 to 8 targets. Outside that range you get `CCP-ROLE-002`.
- A multi-target role cannot have keys other than `targets`. Each target is an object with `runner` and that runner's keys, and declared runners can be used too. You cannot put `targets` inside a target or refer to another role.
- Every target receives the same task and runs in parallel. Because each target has its own model and options, you cannot give `--model` to a multi-target role; if you do, it is rejected with `CCP-INVALID-001` and no CLI runs. The `action` tells you to put `model` on each entry of `targets` in the config file. On the command line it accepts only `--background`, `--timeout-ms`, and `--cwd`.
- The result is one envelope. `summary` starts with `fan-out N targets: K ok, M failed`, followed by one line per target, all kept within 500 characters. A successful target appears as `[runner/model] summary`, and a failed one as `[runner] error code: message`. `details.targets` has seven keys per target: `runner`, `model`, `ok`, `error_code`, `recovery`, `job_id`, and `result_path`.
- The `result_path` file holds, for each target, the child's full summary (already cut to 500 characters or less by the child), its `job_id`, the child's `result_path`, and the error code. A response longer than 500 characters is in the child's `result_path`.
- If only some targets fail, the result is a success envelope (exit code 0) and the failed targets show up in `details.targets`. Only when every target fails do you get `CCP-ROLE-004`. If a failed target's `recovery` is `fallback_claude`, it is recorded in `details.targets` as `user_action_required`, and the per-target section of the result file does not tell you to redo the task in Claude. Read the target's `error_code` for the original cause. A role with a single target (one that uses `runner`) has no such conversion and returns the same envelope as a direct call.
- One time limit applies to the whole, and each target gets `min(the target's timeout_ms, whole - 10000 ms)`. Without `--timeout-ms` the whole time is 600000 ms, so a target's `timeout_ms` cannot exceed the whole time minus 10000 ms; pass `--timeout-ms` as well to go longer. If the whole time is shorter than 15000 ms, you get `CCP-ROLE-005`.
- The token values are the sum over the successful targets.
- If several targets use the same runner, several instances of the same CLI run at the same time. Running them with write permission in the same working directory can make their work collide, so avoid it. Whether such a combination is safe has not been verified.
- A call with `--background` gets a single `job_id` for the whole role. Each target's job is recorded separately, and its `job_id` is in the result's `details.targets`. A foreground codex target leaves no job record, so its `job_id` and `result_path` are null.
- If every target of a multi-target role called with `--background` fails, the job becomes `failed`. `/ccp:role-result` then returns `CCP-JOB-004` (the result file is missing), not `CCP-ROLE-004`. Find the cause in `details.error` of that envelope or of `/ccp:role-status`; `stderr_head` has one line per target with its error code. Unlike the foreground result, the lookup does not carry `details.targets`.

## The claude runner

With `claude` as the `runner`, the Claude Code CLI runs headless (`claude -p`).

- Check installation and sign-in with `/ccp:claude-setup`. Either `ANTHROPIC_API_KEY` must be set or the Claude config directory (`CLAUDE_CONFIG_DIR`, `~/.claude` by default) must exist, and then the exit code of `claude auth status` decides. Its output can contain account information, so it is not copied into the envelope or job files.
- The executable is looked up in this order: the environment variable `CCP_CLAUDE_BIN`, `~/.local/bin/claude`, then `claude` on PATH.
- It always runs with `--safe-mode`. The child session does not read hooks, `CLAUDE.md`, skills, plugins, or MCP, which keeps this plugin's hooks from running again in the child session and also reduces the input size. This flag cannot be turned off.
- The `sandbox` key is the Claude Code permission mode. It must be one of `acceptEdits`, `auto`, `bypassPermissions`, `manual`, `dontAsk`, and `plan`; any other value gives `CCP-ROLE-002`. If you leave it out, `--permission-mode manual` is always passed. Regardless of the default permission mode in your user settings (for example `auto`), reads work and file writes and shell commands are denied. A role that must edit files or run commands needs a `sandbox` value in a role of the global file. Which mode is enough, check in your own environment. `sandbox` can be used only in roles in the global file.
- The task is passed after `--`, so a task that starts with `-` is not read as an option.
- It uses the same Anthropic subscription limit as the main session. Even in safe mode, each call adds about 19K tokens of input (measured with haiku on 2.1.332; without safe mode it was about 63K). When the limit is reached, you get `CCP-CLAUDE-007`. Check the cost of a call in `details.cost_usd`. This is also why the examples use haiku.
- Its use overlaps with Claude Code's built-in subagents (the Agent tool). If all you need is to separate the main context, a built-in subagent may be enough; the claude runner makes sense when you want to fix the model and permission mode per role in a config file, or mix it into multiple targets.
- Behavior was confirmed on claude 2.1.332, and the minimum version the adapter declares is 2.0.0. A version lower than that, or an older version that does not recognize a flag, gives `CCP-CLAUDE-005`. The session-start check also checks an installed claude and, if there is a problem, shows the `/ccp:claude-setup` guidance. The check is capped at 5 seconds per CLI and 15 seconds for the whole hook, so if all three CLIs stop responding, it can be cut off at the hook limit.

## Image roles

There is no image-specific code. An image role is an ordinary role that uses antigravity as its runner.

```json
"image": { "runner": "antigravity" }
```

```
/ccp:role image Make a solid blue circle with the image generation tool, and write the saved file path in your answer
```

CCP guarantees the following three things.

- The role resolves to antigravity, and the model and time-limit options are passed with the same arguments as when you call `/ccp:antigravity-rescue` directly.
- Even if agy prints a quota-exceeded sentence with exit code 0, that sentence shows up in the summary of the success envelope, and there is no retry or substitution by another runner.
- If agy writes an image path in its answer, that sentence is delivered in the summary or the `result_path` body. CCP does not extract or verify the path.

CCP does not guarantee the following five things.

- That the image file is created, that it exists, or that the path is correct. Even if the task text tells agy to use the tool, agy may draw the picture with code instead of the tool.
- The output location. Images generated with the tool have been observed to be saved in agy's brain directory (`~/.gemini/antigravity-cli/brain/<conversation ID>/`), not in the job directory. There is no flag to set the location. The path may be missing from the summary, which is cut at 500 characters, so look for it in the body of the `result_path` file.
- The choice of the image model. The role's `model` selects the model that leads the response; the image is generated by a separate model that agy decides.
- A determination of quota exhaustion from the exit code. agy may exit normally even when the quota is exceeded, so the envelope can come back as a success. Read the sentence in the summary and decide for yourself.
- Prevention of exhausting the image quota. Image generation uses a separate quota, estimated at about 14 per 5 hours. This figure is an estimate, and CCP neither counts nor blocks calls.

## Security

The rules are as follows.

- **A role in the project file cannot have a `sandbox` key.** The same applies to each target of a multi-target role. If present, the call is rejected with `CCP-ROLE-002` and no CLI runs. `message` shows the project file path, the role name, and the key. This rule stops a config file inside a repository from deciding a privilege escalation such as `codex` with `danger-full-access` or `claude` with `bypassPermissions`. Put a role that needs write permission in the global file (`~/.claude/ccp.json`).
- If a project role overrides a global role of the same name without `sandbox`, it runs, but the permission value is gone. It runs with the runner's default permissions.
- Writing a privilege-raising value in the global file is allowed, but decide carefully. In particular, `codex` with `danger-full-access` and `claude` with `bypassPermissions` let the delegated CLI edit files and run commands without confirmation. An antigravity role, as in a direct call, adds `--dangerously-skip-permissions` by default (see [Getting started](./getting-started.md)).
- A project file you commit applies to everyone who gets the repository. When you open a repository you do not trust, check the contents of `.claude/ccp.json` first. A project role can still choose a runner, a model, `cwd`, and `mcp`, and can call a runner declared in the global file by name. A project role can also set every placeholder value of a runner declared in the global file, so do not open a value that governs permissions or the reach of access as a placeholder.
- The only pattern to add to the allow list (`permissions.allow`) is `role-companion.mjs *`. Do not add the internal entry points (`role/target.mjs`, `role/fanout.mjs`) to the allow list, because they receive an already resolved runner definition on the command line and run it without the global config check.
- Do not write secret values in the config file or the task. The task and the role values of a declared runner may be visible in the process list of the host that runs the CLI.

## Lookup and cancel

- `/ccp:role-status <job_id>` returns the progress state, and `/ccp:role-result <job_id>` returns the summary and `result_path` of a completed result. Neither command reads config files; they pick the adapter from the `mode` recorded in the job record, so lookups work even if you edit or delete the config after the call was accepted.
- The role is resolved when the call is accepted, so after you accept a job with `--background`, editing the config does not change it; an already accepted job runs with the values at acceptance time.
- Only jobs of roles that use codex or antigravity as the runner can also be viewed with the per-CLI commands such as `/ccp:codex-status` and `/ccp:antigravity-status`. `/ccp:role-status` can show a job of any runner.
- There is no slash cancel command. To cancel a background job, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/role-companion.mjs" cancel <job_id>`.
- By default the result file is `<project root>/_workspace/_jobs/<job_id>/result.md` (the environment variable `CCP_JOBS_DIR` can change where jobs go). The directory `result_path` points to is the job directory, and a declared runner's `{job_dir}` is the same directory. A foreground codex call leaves no job record, so `result_path` can be null.

## Error codes

This feature added 15 error codes. The cause and response for each code are also in [Troubleshooting](./troubleshooting.md).

| Code | Cause | Next action | recovery |
|---|---|---|---|
| `CCP-ROLE-001` | A config file could not be read (read failure, JSON error, top level not an object) | Fix or delete the file named in the message and rerun. The other file is not used in its place | user_action_required |
| `CCP-ROLE-002` | The role definition is invalid: missing or invalid role name, undefined role, unknown top-level key or role key, wrong format, a `sandbox` in a project role, a missing placeholder value, and so on | Fix the file and key in `message`. For an undefined role, check the role list in `action` | user_action_required |
| `CCP-ROLE-003` | The project file has `runners` | Move the declarations to the global file | user_action_required |
| `CCP-ROLE-004` | Every target of a multi-target role failed | Look at each target's code and `recovery` in `details.targets` and rerun the targets you need | user_action_required |
| `CCP-ROLE-005` | The multi-target result could not be read, or the whole time limit is shorter than 15000 ms | Retry. If `--timeout-ms` is below 15000, raise it | retry |
| `CCP-RUNNER-001` | A declared runner exited with a non-zero code | Check `details.stderr_head`, or run the CLI by hand with the same arguments | retry |
| `CCP-RUNNER-002` | A declared runner could not be started | Check that `bin` in the global file is an absolute path or a command on PATH and is executable | user_action_required |
| `CCP-CLAUDE-001` | The claude CLI failed to run (an unclassified failure) | Check `details.stderr_head` and retry | retry |
| `CCP-CLAUDE-002` | The claude CLI JSON output could not be read | Check `details.stdout_head` and retry | retry |
| `CCP-CLAUDE-003` | The selected claude model is not available | Change the model in the role or with `--model` | user_action_required |
| `CCP-CLAUDE-004` | The claude CLI is not installed | Install Claude Code, check PATH, then run `/ccp:claude-setup` | user_action_required |
| `CCP-CLAUDE-005` | The claude CLI version is too old | Update Claude Code and run `/ccp:claude-setup` | user_action_required |
| `CCP-CLAUDE-006` | claude authentication is missing or invalid | Run `claude auth login` or set `ANTHROPIC_API_KEY`, then run `/ccp:claude-setup` | user_action_required |
| `CCP-CLAUDE-007` | The claude usage limit has been reached | Wait for the limit to reset, or use a role with another runner | user_action_required |
| `CCP-AG-003` | antigravity does not recognize the selected model. Some names shown by `agy models` are also rejected at run time | Check the name with `agy models` and fix `--model` or the role's `model`. The job record of the rejected call (`details.error.stderr_head` of `/ccp:role-status`) lists the names the run accepts, so switch to one of those | user_action_required |

This feature also uses `CCP-TIMEOUT-001` for a timeout, `CCP-INVALID-001` for a rejected flag, and `CCP-JOB-*` for a failed job lookup.

## Limitations

- Whether config files are read from a Windows home path has not been verified.
- A role's bool value cannot be turned off on the command line.
- In a foreground `/ccp:role`, the role's `timeout_ms` is overridden by the 540000 the subagent adds. It applies to background calls, direct calls, and the per-target `timeout_ms` of multiple targets.
- A multi-target role's task and target definitions are passed to the aggregator process as one argument. On Linux a single argument cannot exceed 128KB, so a very long task can fail. Built-in runners also receive the task as an argument, so they have the same kind of limit.
- The task of a multi-target role and the role values of a declared runner may be visible in the process list of the same host.
- If you cancel a background multi-target job, the per-target job records may later be marked as failed during cleanup.
- The path by which a child session of the claude runner calls `role-companion.mjs` again can open up in a role with raised permissions. Shell commands were confirmed to be denied under the default permission (`manual`), so this path is blocked there too.
- The claude runner uses the same subscription limit and adds a fixed input of about 19K tokens on every call.
- The guarantees for image roles go only as far as written in [Image roles](#image-roles).
- The config file format has closed top-level keys, and an unknown key is an error. No key is silently ignored.
