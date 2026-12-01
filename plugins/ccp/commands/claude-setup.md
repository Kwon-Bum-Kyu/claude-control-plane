---
description: Verifies Claude Code CLI installation and sign-in, and shows install or sign-in guidance on failure.
argument-hint: ""
allowed-tools:
  - Bash
---

# /ccp:claude-setup

Verifies that the Claude Code CLI (`claude`) is installed and signed in, so it can run as a role runner. On failure, it shows install or sign-in guidance.

## Usage

```
/ccp:claude-setup
```

## Behavior

1. Verify Node.js version (≥ v20). Emit `CCP-SETUP-002` if below requirement.
2. Run `claude --version`. Emit `CCP-CLAUDE-004` if missing, or `CCP-CLAUDE-005` if below 2.0.0 (behavior was confirmed on 2.1.332).
3. Check for a sign-in signal: `ANTHROPIC_API_KEY`, or the Claude config directory (`CLAUDE_CONFIG_DIR`, default `~/.claude`). Emit `CCP-CLAUDE-006` if neither exists.
4. Run `claude auth status` and judge by its exit code alone. Its output (which can contain your account e-mail) is never copied into the envelope or the job files. Emit `CCP-CLAUDE-006` on a non-zero exit.
5. If all checks pass, return an envelope with `details: {claude_version, mode: "claude"}`.

## Invocation Pattern

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/companion.mjs" claude setup
```

## Output (Success)

```json
{
  "summary": "Claude CLI 2.1.332 authentication verified.",
  "result_path": null,
  "tokens": { "input": 0, "output": 0, "estimated": false },
  "exit_code": 0,
  "details": {
    "mode": "claude",
    "claude_version": "2.1.332"
  }
}
```

## Error Codes

| Code | Cause | recovery | Recommended response |
|------|------|:---:|----------|
| `CCP-CLAUDE-004` | Claude CLI not installed | user_action_required | install Claude Code and make sure `claude` is on PATH |
| `CCP-CLAUDE-005` | Claude CLI < 2.0.0 | user_action_required | update Claude Code |
| `CCP-CLAUDE-006` | Not signed in | user_action_required | run `claude auth login` (or set `ANTHROPIC_API_KEY`) and retry |
| `CCP-SETUP-002` | Node.js < v20 | abort | use nvm or install Node from the official distribution |

## Acceptance Criteria

- Respond within 10 seconds (the `claude auth status` probe has that upper bound).
- Show actionable guidance on errors.

## Spec SSOT

- `plugins/ccp/scripts/core/runtime.mjs:handleSetup`
- `plugins/ccp/scripts/adapters/claude.mjs` `bin` / `version` / `auth` (CLI discovery, version check, sign-in check)
- `plugins/ccp/schemas/envelope.schema.json` (output self-validation)
