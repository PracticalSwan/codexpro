# Advanced workflows

For installation and first connection, use [Getting started](../GETTING_STARTED.md). For the tool inventory, see [Features](../FEATURES.md).

## Inspect, edit and verify

1. Call `server_config` and open the intended workspace. Retain its workspace ID.
2. Resolve `instructions_for_path` for the targets. Gather relevant files, code and Git state before editing.
3. Use `write`, `edit` or `apply_patch` with current source evidence and SHA-256 preconditions where supported.
4. Run the smallest relevant checks and inspect their actual output. Review `show_changes` before publishing.

For coordinated edits, prepare a SHA-guarded change set, inspect its paths, then apply it. Use `operation_status` for ambiguous outcomes; do not blindly repeat writes. [Checkpoints](checkpoints.md) explain rollback.

Instruction discovery uses the selected nonempty `AGENTS.override.md` or `AGENTS.md` under `CODEX_HOME` (default `~/.codex`) and project/nested instructions. Returned context is bounded and redacted; an incomplete result is not evidence that no additional instructions exist.

## Bash transcript selection

The default `auto` returns compact output after normal exit 0 and full output on failure. Request `compact` or `full` explicitly when needed; this only changes presentation. Structured results retain bounded redacted stdout/stderr and termination metadata. Inspect existing output before rerunning a command. Set a saved default with `codexpro settings set --bash-transcript auto` (or `compact`/`full`); it applies on the next launch.

Native Windows Bash can truncate oversized inline commands. Keep them within 8,000 UTF-16 code units; use guarded file tools or an inspected workspace script for larger payloads.

## Long-running work and recovery

| Need | Mechanism |
| --- | --- |
| Run a command that outlives a tool call | Workspace process; inspect status/output by ID |
| Run verification asynchronously | Durable check or verification job |
| Resume interrupted structured work | Job status and supported resume operation |
| Apply multiple edits together | Prepared change set |
| Recover a task in another session | Task snapshot and current workspace evidence |
| Execute an approved multi-step goal | [Goals](goals.md) |

These are distinct mechanisms, not interchangeable background agents. A batch cursor resumes bounded enumeration; it does not run work in the background. Per-operation limits still apply.

## Scratch artifacts

In supported Full host-Bash workspaces, call `scratch_artifact` with `{"action":"create"}`. Retain the returned ID. Use preview, then remove by `artifact_id` only after confirming ownership and intended contents. Never use the scratch tool to remove unrelated files. See [Security](../SECURITY.md).

## Testing and inspection

[Testing Labs](testing-labs.md) provide bounded counterfactual tests and offline contract fixtures. Use ordinary project tests for production behavior. Inspect documents, notebooks, tables, images and archives through the dedicated read tools; import attachments in workspace-write mode using supported ChatGPT file references (`download_url`, `file_id`, optional `mime_type`/`file_name`). Arbitrary URLs are rejected; overwrite is off by default.

Optional CodeGraph and LSP can supplement direct reads. Inspect provider status before using it; sync an existing index only when needed.

## Git publication

Inspect status and diff, run preflight, stage explicit paths, and commit against the expected branch, HEAD and staged set. Push only to an authorized destination when the capability and policy permit it. [Hooks](hooks.md) describes the optional staged-commit guard.

## Handoff workflows

Use handoff mode when another authorized local agent will implement a plan. `handoff_to_agent` or `handoff_to_codex` prepares the handoff; `read_handoff` and `wait_for_handoff` inspect its status. Preparation does not launch an agent.

Local terminal-only commands: `codexpro execute-handoff`, `codexpro watch-handoff`, and `codexpro loop-handoff`. See `codexpro --help` for supported agent options, dry-run, bounded review iterations and explicit `--allow-remote-mutations`. Use only trusted local executors and reviewers; remote Git/GitHub mutations are blocked by default. Reconcile `interrupted` or `orphaned` receipts before retrying external actions.

For models without MCP tools, export bounded project context:

```bash
codexpro pro-bundle --root /path/to/repo --copy
```

Review the bundle before sharing. Context export is not a live connection.

## Optional local-service probe

Enable only for trusted local services. Use `codexpro settings user-default --local-service-probe on` for future profiles, or `codexpro settings set --local-service-probe on` for the current profile. Use `off` to disable. Full mode is required. See [Security](../SECURITY.md) for the request boundary.

## Optional Docker execution

Set `CODEXPRO_EXECUTION_BACKEND=docker` and `CODEXPRO_DOCKER_IMAGE` to an existing local image before launch. See `config.example.env` for resource limits. Use only supported workspace-process operations on a verified Docker host. CodexPro does not pull images automatically or broaden the mount; Goals remain host-only.

## Cards and activity

Rich cards are optional views of selected tool results. Disable them with `--tool-cards off` if desired. The MCP host decides what activity remains visible. Use [activity log](activity-log.md), operation receipts and task snapshots for their respective recovery purposes.
