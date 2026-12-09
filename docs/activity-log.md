# Activity log

CodexPro keeps a bounded, sanitized activity/evidence ledger outside each project under the per-user activity directory. It is audit evidence, not an event-sourced execution engine.

## Recorded evidence

Records contain only an action, status, timestamp/sequence, optional duration, existing operation/check/process/Goal IDs, bounded workspace-relative paths, and a sanitized short summary. Each workspace has an independent monotonic sequence cursor.

`status` describes whether the CodexPro action itself completed (`ok`) or failed (`error`); it is not the domain result of a test suite. For check/verification actions, the sanitized summary distinguishes passed, failed, and not-run outcomes while the associated check/operation result remains the authoritative detailed evidence.

The read-only `activity_log` MCP tool accepts `after_sequence`, `kinds`, `statuses`, and a bounded `limit`. Reading the ledger is observational: `activity_log` is excluded from its own activity append path, so repeated reads do not advance the workspace sequence by themselves.

## Reading evidence

For a bounded recent check/operation review:

```json
{"after_sequence":0,"kinds":["check","operation"],"limit":50}
```

This is an `activity_log` argument object; add the actual `workspace_id` for a shared runtime. Continue using the returned `nextSequence` as the next `after_sequence`. Do not derive an OS process ID, command exit status or transaction success from a summary alone. Follow the recorded operation/check/Goal identifiers to the detailed evidence where available.

## Retention and configuration

By default, the ledger retains up to 2,000 records and 2,000,000 bytes per configured store boundary; inspect the runtime configuration rather than assuming historical records remain available. Operators can tune `CODEXPRO_MAX_ACTIVITY_RECORDS` and `CODEXPRO_MAX_ACTIVITY_BYTES`. Rotation means the absence of a record is not proof that an operation never occurred.

## Privacy and failure behavior

The ledger does not persist prompts, unrestricted source text, raw stdout/stderr, authentication values, full environment data, or arbitrary absolute paths. Storage is JSONL under `CODEXPRO_ACTIVITY_DIR`, with deterministic record/byte rotation. A truncated final line is ignored after a crash.

Ledger append failures are observability degradation only: they never fail or roll back an otherwise successful CodexPro operation. Existing telemetry remains the aggregate metrics source.
