---
description: "Checks the current status of a job created by /ccp:role with --background."
argument-hint: <job_id>
allowed-tools:
  - Bash
---

# /ccp:role-status

Checks the progress state of a job created by `/ccp:role` in background mode (queued / running / completed / failed / cancelled / timeout). If the job is still `running` but its worker process has exited, the companion records it as `failed` before reporting (the same rule the `SubagentStop` hook uses), so `details.state` shows `failed` instead of `running`. Jobs of roles that run Codex or Antigravity can also be checked with `/ccp:codex-status` and `/ccp:antigravity-status`.

## Usage

```
/ccp:role-status <job_id>
```

## Invocation Pattern

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/role-companion.mjs" status <job_id>
```

## Output (Success)

```json
{
  "summary": "job <uuid> state=running",
  "result_path": null,
  "tokens": { "input": 0, "output": 0, "total": 0 },
  "exit_code": 0,
  "details": {
    "mode": "claude",
    "job_id": "<uuid>",
    "state": "running",
    "pid": 32154,
    "started_at": "2026-04-30T12:34:56.789Z",
    "completed_at": null
  }
}
```

## Error Codes

| Code | Cause | recovery |
|------|------|:---:|
| `CCP-JOB-001` | job_id does not exist | abort |
| `CCP-JOB-003` | meta.json is corrupted | abort |
| `CCP-INVALID-001` | missing job_id argument | abort |

## Spec SSOT

- `plugins/ccp/scripts/role-companion.mjs` (picks the adapter from the job's recorded mode)
- `plugins/ccp/scripts/core/runtime.mjs:handleStatus`
- `plugins/ccp/scripts/core/jobs.mjs` (job-meta read/write)
- `plugins/ccp/schemas/envelope.schema.json`
