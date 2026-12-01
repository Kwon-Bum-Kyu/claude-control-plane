---
description: Retrieves the result of a completed /ccp:role background job (summary + result file path). Raw result content is not included in the envelope.
argument-hint: <job_id>
allowed-tools:
  - Bash
---

# /ccp:role-result

Retrieves the result of a completed job created by `/ccp:role`. The only text allowed into main context is the summary (≤500 chars) plus the result file path, and the body is exposed only when the user explicitly asks to read it (double-billing prevention — subagent isolation principle). Jobs of roles that run Codex or Antigravity can also be read with `/ccp:codex-result` and `/ccp:antigravity-result`.

If the envelope carries `summary_truncated: true`, the `summary` was cut at a sentence boundary and is not the whole response — `result_path` holds the untruncated body. That still does not license an automatic read: consult it, preferring a scoped read over the whole file, only when the summary genuinely is not enough for the judgment you are making right now — never as a reflex immediately after the call returns.

## Usage

```
/ccp:role-result <job_id>
```

## Invocation Pattern

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/role-companion.mjs" result <job_id>
```

## Output (Success)

```json
{
  "summary": "≤500-char summary",
  "result_path": "_workspace/_jobs/<uuid>/result.md",
  "tokens": { "input": 120, "output": 580, "estimated": true },
  "exit_code": 0,
  "details": {
    "mode": "claude",
    "job_id": "<uuid>",
    "duration_ms": 18430
  }
}
```

## Error Codes

| Code | Cause | recovery |
|------|------|:---:|
| `CCP-JOB-001` | job_id does not exist | abort |
| `CCP-JOB-002` | job still in progress (queued/running) | retry |
| `CCP-JOB-004` | result file missing or job ended in failure | abort |
| `CCP-INVALID-001` | missing job_id argument | abort |

## Spec SSOT

- `plugins/ccp/scripts/role-companion.mjs` (picks the adapter from the job's recorded mode)
- `plugins/ccp/scripts/core/runtime.mjs:handleResult`
- `plugins/ccp/schemas/envelope.schema.json`
