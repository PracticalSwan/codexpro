# Advanced workflows

For installation and first connection, use [Getting started](../GETTING_STARTED.md). For the tool inventory, see [Features](../FEATURES.md).

## Select the correct workspace

For each new MCP session, call `server_config` and `open_current_workspace` or `open_workspace`. Keep the returned `workspace_id` in all subsequent workspace-specific arguments; examples below omit it for readability. Never substitute an old chat's implicit selection. If the ID is unknown after reconnection, reopen the authorized root and reconcile ongoing operation IDs against the selected workspace before continuing.

For example, to inspect a TypeScript module:

- `instructions_for_path` with `{"path":"src/service.ts"}` to resolve applicable instructions.
- `gather_context` with `{"target_path":"src/service.ts","strategy":"task","include_tests":true,"max_bytes":30000}` for bounded related evidence.
- `read` with `{"path":"src/service.ts"}` to confirm the actual code and hash. Read matching tests and configuration before editing.

These are MCP tool argument objects, not shell commands. Paths are examples; use the real workspace-relative paths. A context batch that returns a continuation token must be continued with the same query, not treated as a completed inventory.

Context target_tokens is an approximate evidence-body byte budget (four bytes per estimated token), not an exact tokenizer or total MCP-envelope limit. bytes counts UTF-8 section bodies and is bounded by effectiveMaxBytes. deliveredTextBytes also includes Markdown section headings and separators, so it can be larger; structured metadata and the MCP envelope are additional overhead. Inspect instructionsComplete, requiredInstructionSources, partialSections and truncated before editing. If instructions are incomplete, call instructions_for_path separately. Multi-read requestedRangeComplete describes delivery of the requested range; truncated may still indicate an intentional partial-file range. The delivered endLine never includes omitted lines.

Legacy result format remains the default. v0.36.0 supports explicit result_format: compact on read_many, search_many, gather_context and prepare_subtask_context for clients that expose structuredContent. Compact retains canonical structured evidence and replaces duplicated text with a summary. Use legacy if a client cannot expose structured content. All four tools declare structured success schemas; partial item failures retain explicit error records. gather_context can persist internal continuation metadata and is marked non-destructive rather than read-only in ordinary mode. In connection-test mode it uses non-persisting context assembly, retains read-only annotations, and exposes no continuation input. Context cache and batch source identity include the full effective policy and policy-document digest. The refreshed v0.36.0 ChatGPT Full Tunnel returned equivalent canonical evidence in both formats for all four tools. Other hosts and configurations require their own compatibility checks; do not assume support from local SDK tests alone.

## Inspect, edit and verify

1. Call `server_config` and open the intended workspace. Retain its workspace ID.
2. Resolve `instructions_for_path` for the targets. Gather relevant files, code and Git state before editing.
3. Use `write`, `edit` or `apply_patch` with current source evidence and SHA-256 preconditions where supported.
4. Run the smallest relevant checks and inspect their actual output. Review `show_changes` before publishing.

For coordinated edits, prepare a SHA-guarded change set, inspect its paths, then apply it. Use `operation_status` for ambiguous outcomes; do not blindly repeat writes. [Checkpoints](checkpoints.md) explain rollback.

Instruction discovery uses the selected nonempty `AGENTS.override.md` or `AGENTS.md` under `CODEX_HOME` (default `~/.codex`) and project/nested instructions. Returned context is bounded and redacted; an incomplete result is not evidence that no additional instructions exist.

### Transactional edit example

For coordinated changes to two files, first read both with `read_many`. Use their returned SHA-256 values and the complete proposed text in `prepare_change_set`:

```json
{
  "changes": [
    {"path":"src/example.ts","content":"export const answer = 42;\n","expected_sha256":"SHA256_FROM_READ"},
    {"path":"tests/example.test.ts","content":"REVIEWED_TEST_FILE_CONTENT","expected_sha256":"SHA256_FROM_READ"}
  ]
}
```

Replace placeholder strings with actual file content and full 64-character hashes. These illustrative values must not be applied literally to an existing project. Review the prepared paths; then call `apply_change_set` with its returned `change_set_id`. If preconditions fail, reread the affected files and reconcile changes. Do not simply discard the preconditions.

For a single exact replacement, use `edit` with `old_text`, `new_text`, `expected_replacements:1` and the current hash. If a mutation response is lost, inspect its `operation_id` when available; where a tool supports idempotency, retry only the identical request with the original key after reconciling state. A new key represents a new operation. Use conditional rollback only when the user wants the previous touched-file state restored.

## Bash transcript selection

The default `auto` returns compact output after normal exit 0 and full output on failure. Request `compact` or `full` explicitly when needed; this only changes presentation. Structured results retain bounded redacted stdout/stderr and termination metadata. Inspect existing output before rerunning a command. Set a saved default with `codexpro settings set --bash-transcript auto` (or `compact`/`full`); it applies on the next launch.

Native Windows Bash can truncate oversized inline commands, so the server rejects commands above 8,000 UTF-16 code units before execution. Use guarded file tools or an inspected workspace script for larger payloads.

For a bounded command whose successful output is important, for example:

```json
{"command":"git status --short","cwd":".","timeout_ms":10000,"transcript":"full"}
```

Inspect both exit code and termination/truncation evidence. A timeout or a lost client response is not proof that a command had no side effects. Compact mode still preserves structured output subject to retention limits. Full does not mean unlimited output. A configured session guard requires the matching `session_id`; it does not attach to an interactive terminal or another agent.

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

### Managed workspace processes

Choose `start_workspace_process` for an existing long-running project command such as a local development server, with authorized side effects:

```json
{"command":"npm run dev","cwd":"."}
```

This starts a real local process; run it only when authorized and after checking for an existing instance. Keep the returned `process_id`. Use `workspace_process_status` to inspect state and `read_workspace_process_output` with that ID, the previous page's cursor, and a bounded `max_bytes`. Stop with `stop_workspace_process` only for that owned process when requested or no longer needed. Do not reuse a stale process ID as an OS PID. Managed process handles are tied to the owning runtime, unlike durable job records.

### Trusted verification jobs

Call `run_checks` with no `check_ids` to discover existing checks. Review the returned commands and select only appropriate check IDs. For a short check use `run_checks` with the selected IDs; for a long check use `start_checks` with the same IDs and optional `timeout_ms`. For a change-oriented selection, call `verify_changes` with `run:false` first:

```json
{"changed_paths":["src/service.ts","tests/service.test.ts"],"run":false}
```

Then use `start_verification` with the same reviewed changed paths if the checks will outlive the request. Do not supply arbitrary shell commands to these check tools. Retain the returned `job_id`, inspect `job_status`, and read bounded pages with `read_job_output`. Use the producer's supported `resume_job` only after an interrupted/paused job is reconciled. `cancel_job` checks worker ownership before signalling. Avoid duplicate work when a client disconnects or a job is still running.

Verification status is passed, failed, not_run or incomplete; a completed request that selected no checks is not a successful verification. A passing build is evidence of that build, not necessarily a test run. Inspect source_evidence and job_status freshness independently of the execution result. Untracked files and assume-unchanged or skip-worktree entries can make Git provenance unknown. Resumed results are conservative when their earlier source state cannot be established.

### Resume after a connection or chat interruption

Start with `workspace_snapshot` and `include_recovery:true`, then inspect relevant operations/jobs and current Git state. For explicit cross-session continuity, save a task snapshot containing a goal, inspected files, verification results, decisions and remaining work; store the returned `task_id`. In the next conversation call `load_task_snapshot` with that ID, then revalidate the source and runtime. A snapshot records task evidence, not a model's reasoning or a complete state backup. Treat an indeterminate operation as unresolved until its effects have been checked.

## Scratch artifacts

In supported Full host-Bash workspaces, call `scratch_artifact` with `{"action":"create"}`. Retain the returned ID. Use preview, then remove by `artifact_id` only after confirming ownership and intended contents. Never use the scratch tool to remove unrelated files. See [Security](../SECURITY.md).

## Testing and inspection

[Testing Labs](testing-labs.md) provide bounded counterfactual tests and offline contract fixtures. Use ordinary project tests for production behavior. Inspect documents, notebooks, tables, images and archives through the dedicated read tools; import attachments in workspace-write mode using supported ChatGPT file references (`download_url`, `file_id`, optional `mime_type`/`file_name`). Arbitrary URLs are rejected; overwrite is off by default.

Optional CodeGraph and LSP can supplement direct reads. Inspect provider status before using it; sync an existing index only when needed. A missing index, partial repository map or fallback search is not evidence that a symbol is absent.

### Bounded data inspection examples

| Tool | Argument example | Next step |
| --- | --- | --- |
| `read_notebook` | `{"path":"analysis.ipynb","start_cell":0,"end_cell":4,"include_outputs":true}` | Verify with actual notebook execution only when authorized |
| `inspect_table` | `{"path":"data/sample.csv","max_rows":1000}` | Inspect data quality and sampling coverage; do not extrapolate unsupported totals |
| `inspect_dependency` | `{"package_name":"typescript","package_path":".","symbol":"CompilerOptions"}` | Confirm the owning manifest declares it and an installed package exists |
| `inspect_archive` | `{"path":"assets.zip"}` | Inspect manifest before extracting; extraction needs a new destination |
| `read_document` | `{"path":"specification.pdf","max_output_bytes":20000}` | Review original layout separately where visual evidence matters |

The paths and package names are examples, not assertions about your project. The effective server and workspace limits can make an inspection incomplete. See [resource limits](../FEATURES.md#resource-limits).

## Git publication

Inspect status and diff, run preflight, stage explicit paths, and commit against the expected branch, HEAD and staged set. Push only to an authorized destination when the capability and policy permit it. [Hooks](hooks.md) describes the optional staged-commit guard.

1. Confirm repository root, current branch, HEAD, staged changes, unstaged changes and target remote. Preserve unrelated changes.
2. Call `preflight_changes` with only intended paths. Resolve findings or report blockers before staging.
3. Call `git_stage` with `paths` and the observed `expected_head`.
4. Inspect the staged diff again, including secrets, paths and verification evidence.
5. Call `git_commit` with `message`, `expected_head`, `expected_branch` and the exact `expected_staged_paths`.
6. For explicitly authorized publication, call `git_push` with `remote`, `branch`, `expected_head` (the new commit) and `expected_branch`. Verify remote HEAD and working tree afterward.

A mismatched HEAD, branch, staged set or publication capability is a stop condition for that operation. Re-read and reconcile; never use a force push, blanket stage or alternative shell command to bypass a failed guard.

## Handoff workflows

Use handoff mode when another authorized local agent will implement a plan. `handoff_to_agent` or `handoff_to_codex` prepares the handoff; `read_handoff` and `wait_for_handoff` inspect its status. Preparation does not launch an agent.

Local terminal-only commands: `codexpro execute-handoff`, `codexpro watch-handoff`, and `codexpro loop-handoff`. See `codexpro --help` for supported agent options, dry-run, bounded review iterations and explicit `--allow-remote-mutations`. Use only trusted local executors and reviewers; remote Git/GitHub mutations are blocked by default.

The default handoff context directory is `.ai-bridge`. Review `current-plan.md`, the current source state and intended executor before launching. Execution is an operator-owned action, separate from the MCP handoff preparation.

| Command | Lifecycle |
| --- | --- |
| `execute-handoff` | Execute the current plan once; bounded timeout and output |
| `watch-handoff` | Watch the plan file for changes; use `--once` for one pass |
| `loop-handoff` | Execute/review iterations; explicit reviewer command, bounded iteration count, optional test command |

Start with `--dry-run` where applicable. The loop expects the reviewer verdict `CODEXPRO_REVIEW=PASS` or `CODEXPRO_REVIEW=FAIL`; on failure a valid next plan is needed to continue. Use explicit operator confirmation and inspect recorded status/diff/log evidence. Reconcile `interrupted` or `orphaned` receipts before retrying external actions. A process exit does not establish that a handoff's proposed changes were correct.

For models without MCP tools, export bounded project context:

```bash
codexpro pro-bundle --root /path/to/repo --copy
```

Review the bundle before sharing. Context export is not a live connection.

## Optional local-service probe

Enable only for trusted local services. Use `codexpro settings user-default --local-service-probe on` for future profiles, or `codexpro settings set --local-service-probe on` for the current profile. Use `off` to disable. Full mode is required. Example argument object for an explicitly requested, trusted local development service:

```json
{"url":"http://127.0.0.1:3000/health","method":"GET","timeout_ms":3000,"max_body_bytes":4096}
```

Confirm the service and endpoint first; the tool does not infer ownership or guarantee that GET has no side effects. See [Security](../SECURITY.md) for the request boundary.

## Optional Docker execution

Set `CODEXPRO_EXECUTION_BACKEND=docker` and `CODEXPRO_DOCKER_IMAGE` to an existing local image before launch. See `config.example.env` for resource limits. Default Docker ceilings are 512 MB memory, 1 CPU and 256 PIDs (configurable by the operator). Use only supported workspace-process operations on a verified Docker host. CodexPro does not pull images automatically or broaden the mount; Goals remain host-only.

Check the selected backend and availability first, confirm the image contains the toolchain your project actually needs, and verify output and changes against the mounted workspace. The Docker backend does not automatically reproduce the host environment or grant external network access. An unavailable backend fails closed; do not silently switch to host execution.

## Cards and activity

Rich cards are optional views of selected tool results. Disable them with `--tool-cards off` if desired. The MCP host decides what activity remains visible. Use [activity log](activity-log.md), operation receipts and task snapshots for their respective recovery purposes.
