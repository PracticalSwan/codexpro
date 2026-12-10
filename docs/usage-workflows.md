# Workflows

For installation and first connection, use [Getting started](../GETTING_STARTED.md). For the tool inventory, see [Features](../FEATURES.md).

**On this page:** [Runtime](#runtime-management) · [Multiple projects](#multiple-projects) · [Connection checks](#connection-verification) · [Editing](#inspect-edit-and-verify) · [Long-running work](#long-running-work-and-recovery) · [Git](#git-publication) · [Handoffs](#handoff-workflows)

## Runtime management

| Command | Purpose |
| --- | --- |
| `codexpro start` | Start manually from the saved project |
| `codexpro status` | Inspect that workspace's runtime |
| `codexpro doctor` | Diagnose prerequisites and connection |
| `codexpro settings` | Review or edit saved next-launch settings |
| `codexpro stop` | Stop the verified workspace-owned runtime |
| `codexpro profiles list` / `profiles show` | Inspect stored project profiles |
| `codexpro settings set` | Save settings for the next launch |
| `codexpro settings use` | Reuse settings from another profile |
| `codexpro inspect --root . --json` | Bounded local project inspection |
| `codexpro review --root . --staged` | Review staged project changes |
| `codexpro labs` | Discover local testing lab commands |
| `codexpro connection-test --root .` | Separate read-only connection diagnostic; no write or shell tools |

Use `codexpro --help` for flags. The local control page also edits next-launch settings. Stop an existing instance before starting a replacement; CodexPro does not automatically restart user-owned runtimes.

### Runtime and profile lifecycle

A workspace profile stores reusable connection choices; runtime records track the actual launch. Editing saved settings does not change the active process. Use `codexpro status --root . --json` for runtime evidence and `codexpro settings show` for next-launch settings. On an uncertain or already occupied port, inspect ownership rather than killing unrelated processes.

The local status/control page can edit the next-launch profile, but trust, publication and user-owned process authority remain explicit. Stop only the verified instance when you intend to replace it. A tunnel reconnection can recover transport without restarting the MCP server; it is not permission to rerun a lost mutation.

## Multiple projects

Prefer one runtime with explicitly allowed roots:

```bash
codexpro settings set --project /path/to/other/project
codexpro settings show
```

Changes apply on the next manual start. Use `--project` on start for a one-off extra root, or `settings set --clear-projects` to remove saved extras. Ask each conversation to call `open_workspace` for its intended project and retain its returned `workspace_id`. ChatGPT conversations do not necessarily map one-to-one to MCP sessions.

With v0.37.0, explicitly select broad host-directory scope for one manual launch:

```bash
codexpro start --access-profile unrestricted --root /path/to/project --allow-root /path/to/other/projects
```

Repeat `--allow-root` for other intended directories. `--allow-home` explicitly adds the OS user's home directory; prefer narrower project directories when practical. Unlike Full, Unrestricted permits selecting descendant workspaces within those launch-only scopes without configuring each exact project. Use `open_workspace` to select the intended canonical workspace. Authentication, policy boundaries, resource ceilings, protected paths and shell hard denials remain enforced. Saved/inherited allowed-root grants are ignored for that launch. This mode does not confer publication authority or bypass independent write/tool/Bash settings. Confirm the active selection using `codexpro status` and `server_config`. In v0.37.0, ordinary relaunches do not retain it.

**v0.37.1 development candidate — remember a workspace preference.** After configuring the workspace's tunnel, run the desired command from a local terminal (not through an MCP tool), review the exact root/scope list and confirm the expanded preference:

```bash
codexpro settings set --access-profile full
codexpro start
```

For an Unrestricted workspace preference, use `codexpro settings set --access-profile unrestricted --allow-root /path/to/other/projects`. Additional saved host scopes are separate from ordinary saved project roots. `--allow-home` explicitly includes the user's home for an Unrestricted preference. A later plain `codexpro start` restores the saved profile; `start --access-profile safe` overrides it once. Use `settings set --access-profile safe` to change the saved preference, or `settings set --clear-projects` to remove saved additional scopes. Changing saved expanded scope requires local review. `settings show` lists the next-launch profile and saved host scopes; `status` reports the current runtime. Existing Bash/write/tool options remain independent (for example, `--bash off` still disables shell execution). An existing tunnel/profile can be reused, but copying settings to a different workspace does not transfer the expanded access preference or its Full Bash grant. HTTP Settings can preserve the saved preference but cannot select it or add host scopes. Neither terminal confirmation nor the profile is an independent OS security boundary; existing operation protections remain enforced.

Press `o` in the running launcher's control panel to open the local status page. Choose **Settings** to edit connection, tool, write, Bash and other supported preferences for the next manual start. Choose **Manage projects and access** in Settings after pressing `o` in the interactive launcher. In the local operator editor, use the drive/location selector or enter any accessible absolute project folder (not necessarily a descendant of the primary workspace). The running roots and saved next-launch roots are shown separately. Use **Include running project roots in draft** to retain the launch-only projects, or add/remove exact project roots, then choose **Review changes → Save reviewed settings**. Plain `codexpro start` from the same primary workspace restores the saved list. Safe, Full and legacy mode use the additional project list; Unrestricted uses the separately reviewed host-scope list and preserves the ordinary project list for other profiles. No extra `--project` arguments are needed after saving. A one-off startup flag does not save that directory automatically. Use **Refresh saved settings** in the dashboard or press `o` again to refresh the dashboard; the active connector is not restarted. The temporary local editor uses a separately generated operator credential, not the shared MCP token. It expires after 30 minutes; reopen from the launcher if needed. Refreshing the same editor tab retains the temporary session; a separate tab without the operator credential is not authorized. The credential is removed from the address and is not saved to persistent browser storage. The local editor also manages Bash runtime and custom Bash/Git executable paths in its reviewed workspace save, plus global automatic-update and default local-service-probe preferences in a separate save. Credentials, trusted hook enabling and environment-only resource/backend settings retain their documented local workflows. CLI alternatives remain available. If a save reports that settings changed elsewhere, reload and review the new selection before saving again. If a previously saved project directory is missing or its path no longer resolves as reviewed, a normal launch refuses it rather than silently substituting another directory. From the primary workspace, use `codexpro start --clear-projects` for a one-off launch without the saved extras, press `o`, remove or correct the invalid directory in the local editor and review the save. The one-off flag does not itself change saved settings. A busy settings lock normally means another local save is in progress; retry after it finishes. Transient Windows file-sharing failures during snapshot reads and atomic replacement are retried for up to five seconds per retry operation, with fresh ownership and identity checks for writes; malformed JSON or UTF-8 must be repaired locally. If a crashed writer leaves a lock, inspect its exact path and recorded owner and recover it only after establishing that no writer remains; do not delete locks or temporary files indiscriminately. Maintained writers replace complete JSON files atomically, but older runtimes and outside editors do not cooperate with the locks. This is not an OS isolation boundary and introduces no automatic whole-host access or shell-policy bypass.

For separate runtimes, create separate profiles, use distinct valid OpenAI tunnel IDs and different ports. This separates runtime and connection state, not OS-user authority:

```bash
# In project A
codexpro start --port 8787 --openai-tunnel-id tunnel_A...
# In project B
codexpro start --port 8788 --openai-tunnel-id tunnel_B...
```

Replace the placeholder IDs. Two live launchers cannot share one OpenAI tunnel ID.

## Windows native GPU tools

Keep environment inheritance off unless a task specifically needs it. The v0.37.1 restricted host runner preserves validated Windows installation and temporary-directory paths, including `ProgramFiles` and `ProgramW6432` for NVIDIA NVML discovery. On an older runtime, if `nvidia-smi` fails but the native Windows command works, an explicitly scoped command such as `ProgramFiles='C:\Program Files' nvidia-smi -L` can confirm the missing-directory-variable issue on a standard Windows installation. Verify the real path on nonstandard systems. This does not install a CUDA toolkit, change Docker GPU access or establish GPU compute availability by itself.

## Connection verification

Use read-only calls first, with the desired plugin selected in ChatGPT.

1. `server_config`: confirm root, version/build identity, transport-related settings and Bash/write/tool modes.
2. `open_current_workspace`: confirm the canonical root and retain `workspace_id`.
3. `tool_surface_diagnostics` and `effective_policy`: compare expected and registered tools and inspect workspace restrictions.
4. `git_status` or `tree` (if available): confirm that real project evidence can be read.
5. `codexpro_self_test`: diagnose missing executables or optional integrations when relevant.

If a tool is missing, first check mode and optional flags rather than increasing permissions immediately. An installed package does not guarantee that ChatGPT refreshed its tool schema. Reconnect or refresh the plugin through the current UI after a deliberate profile change and manual launch.

### Tunnel prerequisites and failures

The OpenAI tunnel forwards to an authenticated loopback listener (default `127.0.0.1:8787`). The launcher supplies the bearer header to tunnel-client. The Tunnel ID and runtime key are separate. Platform Tunnels Read + Manage permissions are for administration; Read + Use are for the runtime client/tunnel selection. See the [OpenAI tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels).

Start with a small disposable repository and read-only access. For HTTP failures, inspect `connection_diagnostics` to distinguish expired sessions, authentication, capacity and transport interruption. Missing or expired sessions require fresh supported initialization; reconcile operations and Git/file state before repeating a mutation. Never disable authentication or broaden roots to troubleshoot a refusal.

## Select the correct workspace

For each new MCP session, call `server_config` and `open_current_workspace` or `open_workspace`. Keep the returned `workspace_id` in all subsequent workspace-specific arguments; examples below omit it for readability. Never substitute an old chat's implicit selection. If the ID is unknown after reconnection, reopen the authorized root and reconcile ongoing operation IDs against the selected workspace before continuing.

For example, to inspect a TypeScript module:

- `instructions_for_path` with `{"path":"src/service.ts"}` to resolve applicable instructions.
- `gather_context` with `{"target_path":"src/service.ts","strategy":"task","include_tests":true,"max_bytes":30000}` for bounded related evidence.
- `read` with `{"path":"src/service.ts"}` to confirm the actual code and hash. Read matching tests and configuration before editing.

These are MCP tool argument objects, not shell commands. Paths are examples; use the real workspace-relative paths. A context batch that returns a continuation token must be continued with the same query, not treated as a completed inventory.

### Context and result formats

- `target_tokens` estimates evidence-body size at four bytes per token; it is not an exact tokenizer or an MCP-envelope limit.
- `bytes` counts UTF-8 section bodies, bounded by `effectiveMaxBytes`. `deliveredTextBytes` also includes headings and separators. Structured metadata and the MCP envelope add overhead.
- Check `instructionsComplete`, `requiredInstructionSources`, `partialSections` and `truncated` before editing. If instructions are incomplete, call `instructions_for_path` separately.
- For multi-read, `requestedRangeComplete` describes the requested range; `truncated` may still indicate an intentional partial-file range. `endLine` does not include omitted lines.

Legacy result format is the default. Clients exposing structured content can request `result_format: "compact"` on `read_many`, `search_many`, `gather_context` and `prepare_subtask_context`. Compact retains canonical evidence without duplicated text. Partial failures remain explicit. `gather_context` can persist continuation metadata in ordinary mode; connection-test mode is non-persisting. Cache and continuation identity include the effective policy. See the live tool schemas for parameters.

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

Native Windows Bash can truncate oversized arguments. CodexPro keeps the conservative 8,000-unit direct-argument threshold (including UTF-8 and quoting overhead) and transparently switches longer commands to a bounded, framed stdin transport. The complete source is inspected before launch, and a missing terminator or byte-count mismatch prevents evaluation. Both one-shot and managed Bash commands accept at most 100,000 UTF-16 code units. This does not increase the OS argument limit of a nested `python -c`, `node -e`, WSL or Docker invocation; prefer a quoted heredoc such as `python - <<'PY'` for large Python programs, or write and inspect a workspace script. Avoid putting credentials in command text. Use the returned `commandTransport` to distinguish host delivery modes.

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

Then use `start_verification` with the same reviewed changed paths if the checks will outlive the request. Do not supply arbitrary shell commands to these check tools. Retain the returned `job_id`, inspect `job_status`, and read bounded pages with `read_job_output`. Use the producer's supported `resume_job` only after an interrupted/paused job is reconciled. `cancel_job` checks worker ownership before signalling. Avoid duplicate work when a client disconnects or a job is still running. In the v0.37.0 development candidate, resume requires matching effective configuration and policy evidence; if either has changed or the old evidence is absent, retain prior results and start a new reviewed verification run.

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

Set `CODEXPRO_EXECUTION_BACKEND=docker` and `CODEXPRO_DOCKER_IMAGE` to an existing local image before launch. See `config.example.env` for resource limits. Default Docker ceilings are 512 MB memory, 1 CPU and 256 PIDs (configurable by the operator). Use only supported workspace-process operations on a verified Docker host. CodexPro does not pull images automatically or broaden the mount; Goals remain host-only. In the development candidate, detached Goal and verification-job start/resume tools are unavailable with Docker; use supported synchronous checks or a deliberately selected host profile instead. Inspect or cancel existing records under their normal capability rules.

Check the selected backend and availability first, confirm the image contains the toolchain your project actually needs, and verify output and changes against the mounted workspace. The Docker backend does not automatically reproduce the host environment or grant external network access. An unavailable backend fails closed; do not silently switch to host execution.

## Cards and activity

Rich cards are optional views of selected tool results. Disable them with `--tool-cards off` if desired. The MCP host decides what activity remains visible. Use [activity log](activity-log.md), operation receipts and task snapshots for their respective recovery purposes.
