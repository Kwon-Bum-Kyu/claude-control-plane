---
description: Delegates heavy summarization, analysis, and large-context processing to Antigravity CLI (`agy`) to reduce main Claude context tokens.
argument-hint: <task> [--background] [--max-tokens N] [--files <glob>] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]] [--model NAME] [--sandbox] [--cwd DIR]
allowed-tools:
  - Bash
  - Agent
---

# /ccp:antigravity-rescue

Delegates work to an Antigravity CLI subagent to reduce main Claude context tokens. Only a 3-line summary and result file path are returned to the main agent (double-billing prevention — see docs/en/architecture.md in the CCP repository).

## Delegation

Invoke the `ccp:antigravity-rescue` subagent with the `Agent` tool (`subagent_type: "ccp:antigravity-rescue"`) and pass the raw user request below as its `prompt`, exactly as written. Do not paraphrase, summarize, translate, or rewrite it, and do not add instructions or context of your own. Do not answer the request yourself, and do not run `antigravity-companion.mjs` with `Bash` yourself: the subagent runs it. When the subagent returns, handle its envelope as the sections below describe.

Raw user request:
$ARGUMENTS

## Usage

```
/ccp:antigravity-rescue <task> [--background] [--max-tokens N] [--files <glob>] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]] [--model NAME] [--sandbox] [--cwd DIR]
```

| Argument | Description |
|------|------|
| `<task>` | Task description to delegate to Antigravity (required) |
| `--background` | Detached async execution. Returns `job_id` immediately, then retrieve via `/ccp:antigravity-status` and `/ccp:antigravity-result` |
| `--max-tokens N` | Response token cap (default 4000) — embedded as a soft prompt hint, since `agy` has no `--max-tokens` flag |
| `--files <glob>` | Currently rejected — the companion always returns `CCP-INVALID-001` for `--files` today. `agy` has its own `--add-dir` CLI option for directory scoping, but this flag is not wired to it yet |
| `--timeout-ms N` | Response timeout for the foreground run or the background worker. If omitted, a foreground call through this command uses 540000: the `antigravity-rescue` subagent adds it so the companion answers before the 600000 ms Bash `timeout` the subagent sets. A background call uses the adapter default (600000), and running the companion directly uses 600000 for both. A foreground value above 540000 can return a moved-to-background notice instead of an envelope; use `--background` for long tasks |
| `--fallback-claude` | Skip companion invocation. Main Claude handles the task directly (for reinvocation on the next turn after auth failure) |
| `--mcp NAME[,NAME...]` | Before delegating, run `agy mcp list` once and stop with `CCP-MCP-001` if any named MCP server is not registered, is disabled, or the list cannot be read. Comma-separated; each name starts with a letter or digit and uses only letters, digits, `.`, `_`, `-`. Put the value after a space, as in `--mcp a,b`. Skipped together with `--fallback-claude` |
| `--model NAME` | Passed to `agy` as `--model`. The value is a slug or display name from `agy models`. A wrong value stops with `CCP-AG-003` |
| `--sandbox` | Constrain what the auto-approved tool calls can reach (passed to `agy` as `--sandbox`). Recommended for untrusted input — see the Security Notice below |
| `--cwd DIR` | Directory the delegated `agy` runs in (default: the current directory). Rejected with `CCP-INVALID-001` if it is not an existing directory |

If the task depends on a specific MCP server in Antigravity (for example a browser-automation server), add `--mcp <name>` so a missing or disabled server is reported before delegation instead of the delegated task failing quietly.

## Behavior

1. If `--fallback-claude` is present, return a `mode: "fallback_claude"` envelope immediately and skip companion invocation.
2. If `--mcp` is present, run `agy mcp list` once (60s timeout) and compare it with the named servers. Stop with `CCP-MCP-001` if any is not registered or disabled, or if the list cannot be read. Only server names and enabled states are read from the list output; it is never stored or echoed. A `--background` call goes through this step too, before any job is created.
3. Preflight: the companion verifies Node.js ≥ v20 and `agy --version` ≥ 1.0.0. Authentication relies on `agy`'s keyring silent-auth or `ANTIGRAVITY_API_KEY`.
4. Foreground: synchronous execution. The companion runs `agy --log-file <jobLog> -p <task>`, stores `result.md`, and returns an envelope with a 3-line summary plus character-based token estimates (`tokens.estimated: true`).
5. Background: creates a detached child process, persists `_workspace/_jobs/<uuid>/{meta.json,result.md,stderr.log,agy.log}`, and returns `{job_id, status: "queued"}` within 1 second.

## Security Notice — Automatic Tool-Permission Approval

Every call attaches `--dangerously-skip-permissions`, which auto-approves every tool-permission prompt the delegated `agy` model raises during this call (shell commands, file writes, etc.). This applies to both foreground and background calls. It is on by default because non-interactive `-p` mode has nobody to answer those prompts — without it, any task that needs a tool fails with a soft-denied confirmation.

When the task involves untrusted input (content fetched from the network, files from outside the project, or anything you did not author yourself), pass `--sandbox` as well to constrain what the auto-approved tool calls can reach.

To disable auto-approval entirely, set `CCP_AGY_SKIP_PERMISSIONS=0` (also accepts `false` / `no`, case-insensitive) in the environment before invoking this command. Tasks that need a tool will then fail with the original soft-denied-confirmation behavior instead of running unattended.

## Invocation Pattern

Only the `antigravity-rescue` subagent (`agents/antigravity-rescue.md`) runs the following single Bash pattern. Do not run it from this command; delegate as the Delegation section describes.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/antigravity-companion.mjs" rescue --task "<task>" [--background] [--max-tokens N] [--files <glob>] [--timeout-ms N] [--fallback-claude] [--mcp NAME[,NAME...]] [--model NAME] [--sandbox] [--cwd DIR]
```

## Output (Foreground Success)

```json
{
  "summary": "≤3-line summary (hard cap: 500 chars)",
  "result_path": "/absolute/path/to/project/_workspace/_jobs/<uuid>/result.md",
  "tokens": { "input": 97, "output": 580, "estimated": true },
  "exit_code": 0,
  "details": { "mode": "antigravity", "job_id": "<uuid>", "antigravity_conversation_id": "<uuid|null>" }
}
```

## Output (Background Success)

```json
{
  "job_id": "<uuid>",
  "status": "queued",
  "next_action": "/ccp:antigravity-status <job_id>",
  "details": { "mode": "background", "pid": <number> }
}
```

## Error Codes (Summary)

| Code | recovery | Recommended main-Claude response |
|------|:---:|----------------------|
| `CCP-SETUP-001` | abort | Show Antigravity CLI install guidance (`curl -fsSL https://antigravity.google/cli/install.sh \| bash`) |
| `CCP-SETUP-002` | abort | Show Node.js ≥ v20 install guidance |
| `CCP-OAUTH-001` | fallback | Use `AskUserQuestion` to offer re-auth (run `agy` once), set `ANTIGRAVITY_API_KEY`, `/ccp:antigravity-rescue --fallback-claude`, or cancel |
| `CCP-AG-002` | fallback | Explain quota limits and offer main-Claude fallback |
| `CCP-MCP-001` | abort | Show the `action` commands (register or enable the MCP server) to the user, who runs them and then calls again. Do not run them on the user's behalf |
| `CCP-AG-003` | user_action_required | Run `agy models` to list model names, then fix `--model` |
| `CCP-INVALID-001` | abort | Show usage |
| `CCP-TIMEOUT-001` | retry | Retry or recommend `--background` |

See the `errors` block in `plugins/ccp/scripts/adapters/antigravity.mjs` for the full catalog.

## Acceptance Criteria

- Foreground: respond within the configured timeout (`--timeout-ms`; 540000 ms by default through this command) or return an error envelope.
- Background: return `job_id` within 1 second.
- All errors must use the common envelope (`error.code` regex `^CCP-[A-Z]+-[0-9]{3}$` matches 100%).
- Main-context ingress ≤ 500 characters.
- No automatic fallback — if Antigravity fails, offer options to the user.

## Spec SSOT

- `plugins/ccp/schemas/envelope.schema.json` (envelope contract — `details.mode === "antigravity"`)
- `plugins/ccp/scripts/adapters/antigravity.mjs` `errors` (error code SSOT, merged with `core/errors.mjs`'s shared catalog)
- `plugins/ccp/scripts/core/runtime.mjs:handleRescue` (dispatch logic shared across CLIs)
