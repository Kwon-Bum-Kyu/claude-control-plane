---
description: Delegates work to the runner (or runners) a role in ccp.json points to, so the task runs outside main Claude context.
argument-hint: <role> <task> [--background] [--model NAME] [--cwd DIR] [--timeout-ms N]
allowed-tools:
  - Bash
  - Agent
---

# /ccp:role

Delegates work to the CLI that a named role resolves to (Codex, Antigravity, Claude, or a runner you declared), to reduce main Claude context tokens. A role is defined in `~/.claude/ccp.json` and, optionally, in the project's `.claude/ccp.json`. Only a summary and result file path are returned to the main agent (double-billing prevention — see docs/en/architecture.md in the CCP repository).

## Delegation

Invoke the `ccp:role-rescue` subagent with the `Agent` tool (`subagent_type: "ccp:role-rescue"`) and pass the raw user request below as its `prompt`, exactly as written. Do not paraphrase, summarize, translate, or rewrite it, and do not add instructions or context of your own. Do not answer the request yourself, and do not run `role-companion.mjs` with `Bash` yourself: the subagent runs it. When the subagent returns, handle its envelope as the sections below describe.

Raw user request:
$ARGUMENTS

## Usage

```
/ccp:role <role> <task> [--background] [--model NAME] [--cwd DIR] [--timeout-ms N]
```

| Argument | Description |
|------|------|
| `<role>` | Role name, the first word after the command (required). Lowercase letters, digits, `-` and `_`, starting with a letter. It must be defined in `ccp.json` or the call stops with `CCP-ROLE-002` |
| `<task>` | Task description to delegate (required). Passed to the runner as written |
| `--background` | Detached async execution. Returns `job_id` immediately, then retrieve via `/ccp:role-status` and `/ccp:role-result` |
| `--model NAME` | Model for this call. Overrides the role's `model`. Rejected with `CCP-INVALID-001` for a role with several targets: put `model` on each entry of `targets` in the config file instead |
| `--cwd DIR` | Working directory for the delegated CLI |
| `--timeout-ms N` | Response timeout for the foreground run or the background worker. If omitted, a foreground call through this command uses 540000: the `role-rescue` subagent adds it so the companion answers before the 600000 ms Bash `timeout` the subagent sets. A foreground value above 540000 can return a moved-to-background notice instead of an envelope; use `--background` for long tasks |

Other settings such as the effort level, sandbox mode, and MCP servers belong to the role in `ccp.json`, not to this command line.

## Behavior

1. The companion reads the global config file and the project config file, merges them, and resolves the role to one runner or, for a multi-target role, to several. A missing or broken config file stops the call with `CCP-ROLE-001` and runs no CLI. A role that is not defined, or whose definition is invalid, stops it with `CCP-ROLE-002`.
2. The runner then runs as it would from its own slash command. Flags on this command line win over the role's values.
3. A multi-target role runs its targets in parallel and returns one envelope: a headline such as `fan-out 3 targets: 2 ok, 1 failed` in `summary` and one entry per target in `details.targets`. It fails with `CCP-ROLE-004` only if every target fails. A target's `recovery` of `fallback_claude` is recorded as `user_action_required`; its `error_code` tells the original cause.
4. Background: the role is resolved when the call is made, so editing the config afterwards does not change a queued job. A multi-target role gets one `job_id` for the whole role.
5. A failure is never retried and never handed to Claude silently. Read `error.recovery` and let the user choose the next step.

## Invocation Pattern

Only the `role-rescue` subagent (`agents/role-rescue.md`) runs the following single Bash pattern. Do not run it from this command; delegate as the Delegation section describes.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/role-companion.mjs" rescue <role> [--timeout-ms N] [--background] [--model NAME] [--cwd DIR] -- "<task>"
```

## Output (Foreground Success)

```json
{
  "summary": "≤500-char summary",
  "result_path": "/absolute/path/to/project/_workspace/_jobs/<uuid>/result.md",
  "tokens": { "input": 120, "output": 580, "estimated": true },
  "exit_code": 0,
  "details": { "mode": "claude", "job_id": "<uuid>", "model": "haiku" }
}
```

`details.mode` is the runner that ran: `codex`, `antigravity`, `claude`, `runner` (a declared CLI), or `fanout` (a multi-target role).

## Output (Multi-Target Success)

```json
{
  "summary": "fan-out 3 targets: 2 ok, 1 failed\n[codex] ...\n[claude/haiku] ...\n[antigravity] CCP-AG-003: ...",
  "result_path": "/absolute/path/to/project/_workspace/_jobs/<uuid>/result.md",
  "tokens": { "input": 300, "output": 900, "estimated": true },
  "exit_code": 0,
  "details": { "mode": "fanout", "job_id": "<uuid>", "targets": [ { "runner": "codex", "model": null, "ok": true, "error_code": null, "recovery": null, "job_id": null, "result_path": null }, { "runner": "claude", "model": "haiku", "ok": true, "error_code": null, "recovery": null, "job_id": "<uuid>", "result_path": "/absolute/path/to/project/_workspace/_jobs/<uuid>/result.md" }, { "runner": "antigravity", "model": null, "ok": false, "error_code": "CCP-AG-003", "recovery": "user_action_required", "job_id": "<uuid>", "result_path": null } ] }
}
```

## Output (Background Success)

```json
{
  "job_id": "<uuid>",
  "status": "queued",
  "next_action": "Use /ccp:role-status <job_id> to check progress, then /ccp:role-result <job_id> when ready.",
  "details": { "mode": "codex", "pid": 32154 }
}
```

## Error Codes (Summary)

| Code | recovery | Recommended main-Claude response |
|------|:---:|----------------------|
| `CCP-ROLE-001` | user_action_required | Show the `action` to the user: fix or remove the unreadable config file, then rerun. Nothing was run |
| `CCP-ROLE-002` | user_action_required | Show the `action` to the user: the role name is missing or invalid, or the role definition in `ccp.json` is wrong |
| `CCP-ROLE-003` | user_action_required | Show the `action` to the user: `runners` may only be declared in the global config file |
| `CCP-ROLE-004` | user_action_required | Every target of a multi-target role failed. Show each target's code from `details.targets` and let the user choose which to rerun |
| `CCP-ROLE-005` | retry | The multi-target result could not be read. Retry, with a larger `--timeout-ms` if it is below 15000 |
| `CCP-RUNNER-001` / `CCP-RUNNER-002` | retry / user_action_required | A declared runner exited with an error, or could not be started. Show the `action` to the user |
| `CCP-CLAUDE-001` / `CCP-CLAUDE-002` | retry | The Claude CLI failed to run, or its JSON output could not be read. Check `details.stderr_head` or `details.stdout_head`, then retry |
| `CCP-CLAUDE-003` ... `CCP-CLAUDE-007` | user_action_required | The model is unavailable, the CLI is not installed or too old, authentication is missing, or the usage limit was reached. Show the `action` to the user |
| `CCP-INVALID-001` | abort | Show usage |
| `CCP-TIMEOUT-001` | retry | Retry or recommend `--background` |

The runner's own codes (for example `CCP-AG-003` for an unknown Antigravity model) pass through unchanged. See the `errors` blocks in `plugins/ccp/scripts/role-companion.mjs` and `plugins/ccp/scripts/adapters/` for the full catalog.

## Acceptance Criteria

- Foreground: respond within the configured timeout (`--timeout-ms`; 540000 ms by default through this command) or return an error envelope.
- Background: return `job_id` within 1 second.
- All errors must use the common envelope (`error.code` regex `^CCP-[A-Z]+-[0-9]{3}$` matches 100%).
- Main-context ingress ≤ 500 characters.
- No automatic fallback — if the runner fails, offer options to the user.

## Spec SSOT

- `plugins/ccp/schemas/envelope.schema.json` (envelope contract)
- `plugins/ccp/scripts/role-companion.mjs` `ROLE_ERRORS` (role error codes, merged with `core/errors.mjs`'s shared catalog)
- `docs/en/roles.md` in the CCP repository (role definitions)
