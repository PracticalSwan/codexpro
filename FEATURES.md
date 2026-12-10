# Features

CodexPro exposes MCP tools according to the running configuration and workspace policy. Inspect `server_config`, `tool_surface_diagnostics` and `effective_policy` before relying on a capability.

**On this page:** [Access modes](#access-modes) · [Configuration](#configuration-reference) · [MCP tools](#mcp-capabilities) · [File access](#file-access-and-search) · [Execution](#execution-and-verification) · [Optional capabilities](#optional-capabilities) · [Limits](#resource-limits)

## Architecture and scope

CodexPro Full is a local MCP server and launcher. See [Getting started](GETTING_STARTED.md) for installation and requirements. ChatGPT discovers the advertised tools, submits structured arguments, and receives bounded results. The server resolves the workspace, applies capability and path policy, executes the operation locally, and returns evidence. With the default OpenAI transport, the official tunnel-client forwards requests to the loopback HTTP server; no public project listener is needed. Alternative HTTP transports and local stdio use the same underlying tool implementations.

| Layer | Responsibility |
| --- | --- |
| Launcher | Saved workspace profiles, runtime ownership, transport startup, diagnostics and manual lifecycle |
| MCP transport | Tool discovery, session management, request/response delivery; client-controlled rendering and approval UX |
| Workspace and policy | Canonical allowed roots, explicit workspace selection, capability gates, resource limits |
| Operation layer | File operations, Bash, Git, checks, durable receipts, optional integrations |

The client is responsible for choosing appropriate tools and asking for authorization when required. CodexPro does not provide model inference, an unrestricted remote shell, a persistent AI conversation, or a replacement for OS-level isolation. See the [MCP transport specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) for the protocol layer and [Domain setup](DOMAIN_SETUP.md) for networking.

## Access modes

| Setting | Options |
| --- | --- |
| Tool surface (`--tool-mode`) | `minimal`, `standard` (default), `full` |
| Write mode (`--write`) | `workspace`, `handoff`, `off` |
| Bash mode (`--bash`) | `safe`, `full`, `off` |
| Workflow (`--mode`) | `agent`, `handoff`, `pro` |

The settings are independent: a larger tool surface does not automatically grant Bash, writes, Git push or access to additional roots.

**Access profiles (v0.37.0 and later):** select an access profile locally for one launch with `--access-profile safe|full|unrestricted`. Existing Bash Full alone retains legacy file scope. v0.37.1 additionally supports a locally saved per-workspace preference.

| Access profile | Native filesystem scope | Shell behavior |
| --- | --- | --- |
| Safe | Existing restricted configured-root scope | Safe by default; shell-off independently supported |
| Full | Ordinary generated/dependency files inside exact configured workspace roots | Broad guarded Bash with informational advisories |
| Unrestricted | Ordinary files inside explicitly authorized host-directory scopes; select descendant project directories without configuring each exact project separately | Same guarded Bash and independent operation gates as Full |

An explicit Unrestricted start requires `--root`; add any additional host directory with repeatable `--allow-root` or explicitly select `--allow-home`. It ignores inherited and ordinary saved project-root grants and requires HTTP authentication. In v0.37.1, an explicitly reviewed local Settings selection can save the Unrestricted preference and its separate host scopes. The `o` status page exposes active and saved profiles and links to a temporary independently credentialed local editor for browsing, adding, removing and reviewing additional project roots and separate host scopes. Saved selections are restored per primary workspace on plain manual starts; ordinary HTTP Settings cannot grant access authority. The local editor also supports Bash runtime, custom Bash/Git executables and global auto-update/default service-probe preferences. The local `codexpro settings access` menu remains a CLI alternative. Native tools remain scoped to the selected canonical workspace; switch workspace explicitly for a different project. Policy-bearing directories are separate native-access boundaries; select the governing workspace rather than a child to retain applicable restrictions and resource limits. Workspace access rules and both numeric ceiling families remain enforced in this supported implementation. Unrestricted describes broad operator-selected host scope, not unchecked shell or universal permission.

Both expanded profiles retain protected state, hardlink and identity validation, bounded guarded search, specialized readers, literal-file Git staging and bounded content-producing Git scope. Shell advisories on accepted commands are informational, not consent; hard denials and high-impact authorization remain. `settings show` reports next-launch defaults; `status` reports the active profile. No automatic host-wide grant or OS elevation. In v0.37.1, use `codexpro settings set --access-profile full` (or `unrestricted` with explicitly reviewed scopes) in a local terminal to remember the preference. Plain `codexpro start` restores it; an explicit start flag overrides it once. See [usage workflows](docs/usage-workflows.md). Check the installed version and running configuration before using these options. A saved or inherited Bash setting can take precedence over the expanded profile's Full Bash default; explicitly select `--bash full` only for trusted work.

| Mode | Intended use | Boundary |
| --- | --- | --- |
| Minimal | Low-overhead editing and inspection | Core tools only; no expectation of advanced orchestration |
| Standard | Ordinary development and verification | Structured context and supported process/check tools |
| Full | Advanced engineering workflows | Additional Git, data, recovery and opt-in tools, subject to policy |
| Agent | Direct workspace development | Workspace write is the launcher default in agent mode |
| Handoff / Pro | Planning or context exchange | Handoff-only write default; no generic workspace mutation |
| Safe Bash | Recognized development commands | Command rules; trusted project scripts still run as code |
| Full Bash | Trusted local development | Host-user authority with accident-prevention guards |
| Bash / write off | Read-oriented investigation | Corresponding execution / mutation tools are disabled |

The default launcher profile is Standard, Agent, Safe Bash, with workspace writes. A policy can reduce permissions even for a saved Full profile.

Tool availability depends on the selected mode, optional capabilities and effective policy. Full Bash is trusted host execution, not an OS sandbox. See [Security](SECURITY.md).

## Configuration reference

Use the interactive setup or `settings set` for persisted workspace choices; use start flags for deliberate overrides. For ordinary launcher options, explicit CLI flags take precedence over nonempty environment values, then saved profile values, then defaults. Additional allowed-root settings are composed separately. A workspace policy can only tighten the resulting capabilities.

| Launcher flag | Default / meaning |
| --- | --- |
| `--root` | Current working directory; choose the intended project |
| `--project` | Additional explicit roots; `settings set --project` saves them |
| `--allow-root` | Additional explicit roots for this launch; local `settings set --access-profile full --project <dir>` saves reviewed independent project roots, and `settings set --access-profile unrestricted --allow-root <dir>` saves separately reviewed host scopes |
| `--mode` | `agent`; alternatives `handoff`, `pro` |
| `--tool-mode` | `standard`; alternatives `minimal`, `full` |
| `--write` | `workspace` in agent mode; `handoff` otherwise; `off` disables writes |
| `--bash` | `safe`; alternatives `full`, `off` |
| `--bash-runtime` | `auto`; Windows `native-bash` or explicit `wsl` |
| `--bash-executable` / `--git-executable` | Explicit executable path overrides |
| `--bash-transcript` | `auto`; `compact` or `full` |
| `--bash-session` / `--require-bash-session` | Optional matching shell label |
| `--codex-sessions` | `off`; opt in to `metadata` or `read` |
| `--host` / `--port` | `127.0.0.1` / `8787` |
| `--tunnel` | `openai`; see [HTTP alternatives](DOMAIN_SETUP.md) |
| `--openai-tunnel-id` / `--tunnel-client` | Tunnel identity and optional executable path |
| `--tool-cards` / `--analysis` | `on`; disable for plain results or reduced analysis |
| `--goals` / `--codegraph` / `--lsp` | Off unless enabled |
| `--artifact-export` / `--local-service-probe` | Off unless enabled |
| `--allow-git-push` / `--inherit-env` | Off unless enabled; grant only when needed |
| `--auto-update` | On by default through user preference |
| `--headless` | Noninteractive launch without prompts, clipboard, browser or control panel |
| `--no-profile` | Ignore saved project profile for the launch |

### Saved settings and launch overrides

Save the desired next-launch profile, then review it:

```bash
codexpro settings set --tool-mode standard --bash safe --write workspace
codexpro settings show
```

For inspection-only operation, select `--write off --bash off` and an appropriate tool surface. For a trusted project requiring advanced tools, select `--tool-mode full` and separately enable only required options. Never use Full Bash to bypass workspace policy or an OS-level permission requirement.

The raw server has additional settings in [Resource limits](#resource-limits) and `config.example.env`. These are operator configuration, not settings agents should raise automatically.

## MCP capabilities

| Area | Tools |
| --- | --- |
| Unified entry | `codexpro` (discover actions with `action=list_actions`) |
| Workspaces | `open_current_workspace`, `open_workspace`, `list_workspaces`, `workspace_snapshot`, `workspace_events` |
| Files and search | `tree`, `read`, `read_many`, `search`, `search_many`, `find_files`, `view_image`, `inspect_workspace` |
| Context | `instructions_for_path`, `gather_context`, `prepare_subtask_context`, `codex_context`, `codexpro_inventory`, `load_skill` |
| Editing | `write`, `edit`, `apply_patch`, `import_file` |
| Transactions and recovery | `prepare_change_set`, `apply_change_set`, `operation_status`, `revert_operation`, `restore_checkpoint` |
| Execution | `bash`, `start_workspace_process`, `workspace_process_status`, `read_workspace_process_output`, `stop_workspace_process` |
| Verification | `run_checks`, `verify_changes`, `start_checks`, `start_verification` |
| Durable jobs | `job_status`, `list_jobs`, `read_job_output`, `cancel_job`, `resume_job` |
| Continuity | `save_task_snapshot`, `load_task_snapshot` |
| Git inspection | `git_status`, `git_diff`, `show_changes`, `git_history`, `git_show`, `git_blame`, `package_graph`, `change_impact` |
| Git publication | `preflight_changes`, `git_stage`, `git_commit`, `git_push` (when enabled) |
| Code intelligence | `code_intelligence_status`, `codegraph_sync` |
| Codex history | `codex_sessions`, `read_codex_session`, `search_codex_session`, `read_codex_session_around` |
| Documents and data | `inspect_archive`, `extract_archive`, `read_document`, `read_notebook`, `inspect_table`, `inspect_dependency` |
| Artifacts and scratch | `export_file`, `scratch_artifact` |
| Testing Labs | `challenge_tests`, `simulate_contract` |
| Local services | `probe_local_service` |
| Goals | `propose_goal`, `approve_goal`, `start_goal`, `goal_status`, `list_goals`, `pause_goal`, `resume_goal`, `cancel_goal`, `review_goal`, `project_goal` |
| Handoffs | `handoff_to_agent`, `handoff_to_codex`, `read_handoff`, `wait_for_handoff`, `export_pro_context` |
| Diagnostics | `server_config`, `tool_surface_diagnostics`, `effective_policy`, `project_trust_status`, `connection_diagnostics`, `local_telemetry`, `activity_log`, `codexpro_self_test` |

## Workspace identity and context

`open_current_workspace` opens the configured root; `open_workspace` selects an explicitly allowed project. Keep the returned `workspace_id` and supply it on subsequent calls. An implicit selected workspace belongs to the MCP session, not necessarily the ChatGPT conversation. Relative paths and working directories resolve against that workspace, not the terminal that launched the client.

Use `instructions_for_path` before a mutation. Instruction discovery combines the selected nonempty user-level instructions under `CODEX_HOME` with repository and nested instructions for the target. `codexpro_inventory` and `load_skill` expose available local context and skills without requiring the agent to assume their locations.

`inspect_workspace` builds a bounded map of languages, project types, entrypoints, symbols and relationships. `gather_context` ranks evidence using task, symbol or change strategies, can include nearby tests/recent Git changes, and accepts byte/token targets. These are relevance aids, not complete static analysis. Follow continuation tokens when the response reports incomplete enumeration; read the original source before editing.

## File access and search

| Operation | Key inputs | Result / limitation |
| --- | --- | --- |
| `read` | `path`, `start_line`, `end_line`, `max_bytes` | Numbered text, SHA-256 and truncation evidence |
| `read_many` | `items`, `max_total_bytes` | Separate per-item results under an aggregate budget |
| `search` | `query`, `path`, `glob`, `regex`, `max_results` | Bounded matches; optional symbol/reference/impact intent |
| `search_many` | Multiple search requests | Batched evidence, not an unbounded filesystem scan |
| `find_files` | Name/path search | Candidate files for further inspection |
| `view_image` | Workspace image path, `max_bytes` | PNG, JPEG, GIF or WebP; no automatic resizing |

Search uses Ripgrep when available; otherwise lexical search and supported regex queries fall back to JavaScript regex semantics. Regex syntax can therefore differ between backends. Generated/dependency directories and other blocked paths are not automatically searchable. Limit queries to meaningful files; truncation does not establish absence.

The live schemas describe the precise accepted inputs. For instance, this is a bounded search argument object:

```json
{"query":"createServer","path":"src","glob":"**/*.ts","max_results":20}
```

The examples in this guide omit `workspace_id` for readability; pass the returned ID when using a shared runtime.

## File mutation and recovery

`write` takes complete file content, `edit` replaces exact text, and `apply_patch` accepts a targeted patch. Supply `expected_sha256` where supported after reading the file; a concurrent change must be reconciled rather than overwritten. For exact replacements, `expected_replacements` guards the intended match count. Use `overwrite:false` for a new file when collision would be unsafe.

`prepare_change_set` records a bounded set of text replacements without changing files. `apply_change_set` rechecks all preconditions and policy before applying. The operation journal returns an `op_*` receipt; supported file mutations also create a `chk_*` checkpoint. Idempotency keys on supported mutations avoid replaying the same operation when its delivery is ambiguous. They are not a general deduplication mechanism for shell commands.

Inspect `operation_status` after a lost or uncertain response. `revert_operation` and `restore_checkpoint` are conditional recovery operations, not repository resets; neither should replace a fresh diff review. See [checkpoints](docs/checkpoints.md) and [transaction recipes](docs/usage-workflows.md).

## Execution and verification

The shared accident-prevention guard checks direct commands in Safe and Full Bash, including recognized nested invocations and selected destructive operations. Workspace policy applies to each requested batch resource and to managed process, verification and Goal launches. Trusted project hooks can be created, reviewed, enabled and revoked locally; editing hook configuration does not grant trust. See [workspace policy](docs/workspace-policy.md) and [hooks](docs/hooks.md). These controls are bounded safeguards, not an OS sandbox.

`bash` runs a bounded command in a workspace-relative directory. It reports structured termination, exit status, output and truncation evidence. Native Windows Bash automatically uses a framed UTF-8 stdin transport for long or quote-heavy commands instead of passing them as oversized process arguments. Both `bash` and `start_workspace_process` accept at most 100,000 UTF-16 code units, subject to the existing safety inspection and execution limits. Incomplete or malformed frames are rejected before evaluation. Individual nested native executables still have their own argument limits; use heredocs or inspected workspace scripts for larger program bodies. The host result reports `commandTransport` (`argv` or `framed-stdin`). Windows auto mode prefers Git for Windows; WSL is an explicit selection.

| Execution primitive | Suitable use | Evidence and recovery |
| --- | --- | --- |
| `bash` | Short, bounded command | Exit status, redacted transcript, operation receipt |
| `start_workspace_process` | One long-running command | `proc_*` handle; status, cursor-based output, stop |
| `run_checks` / `verify_changes` | Trusted existing project checks | Selected check IDs, check results, bounded repair evidence |
| `start_checks` / `start_verification` | Long verification | Durable `job_*` status and bounded output; supported cancel/resume |
| Goal tools | Dependent multi-stage work | Approved task graph, isolated worktree, review fingerprint |
| Batch continuation | Large bounded inspection | Repeat the same request with its continuation token; no background execution |

Calling `run_checks` without IDs discovers eligible checks; it does not accept arbitrary shell text as a check. `verify_changes` selects relevant checks from changed paths and can be called with `run:false` to inspect the selection first. A passed tool call does not imply its test command passed; inspect the actual exit and verification outcomes. See [task workflows](docs/usage-workflows.md#long-running-work-and-recovery).

Verification result status and source freshness are distinct. No selected checks yields not_run and ok:null; it never implies a successful test. Changed or incomplete source evidence requires revalidation. Task snapshots include server-captured identity when available and remain advisory; a stale or unknown snapshot cannot grant authorization. Workspace event cursors require rebaselining after coverage or policy changes.

## Git and repository intelligence

Use `git_status`, `git_diff` and `show_changes` to distinguish working tree and staged content; `git_history`, `git_show` and `git_blame` provide revision evidence. `package_graph` and `change_impact` help scope review and verification. Their results remain bounded and should be checked against project manifests and affected source.

Publication is explicit. `preflight_changes` checks selected paths; `git_stage` requires the expected HEAD and explicit files; `git_commit` requires the expected branch, HEAD and complete staged set; `git_push` requires separately enabled permission and expected branch/HEAD. No Goal, handoff or ordinary edit authorizes publication by itself. See [Git workflow](docs/usage-workflows.md#git-publication).

## Structured project evidence

| Tool | Input / use | Boundary |
| --- | --- | --- |
| `read_document` | PDF, DOCX, PPTX or XLSX | Bounded extracted text/metadata, not a rendered layout or macro execution |
| `read_notebook` | Jupyter notebook, zero-based cell range or selected indices | Cell sources and optional existing output summaries; no kernel execution |
| `inspect_table` | CSV, TSV, JSONL or NDJSON | Bounded rows, schema/type and quality counts, numerical summaries and deterministic samples |
| `inspect_dependency` | Direct Node dependency name and owning package path | Workspace-local installed package evidence; no arbitrary dependency-tree browsing or package execution |
| `inspect_archive` / `extract_archive` | ZIP path and new destination for extraction | Entry, expansion and compression-ratio limits; blocked paths and unsafe links rejected |
| `import_file` | Supported ChatGPT attachment reference, destination, optional expected hash | HTTPS file reference validation, byte limits, overwrite disabled by default |
| `export_file` | Workspace-relative file | Bounded embedded resource; explicit opt-in required |
| `probe_local_service` | Loopback HTTP URL, GET or HEAD, timeout and body cap | No arbitrary remote host, credentials, redirects, proxies or custom headers |

These tools avoid launching full applications for routine evidence collection. For example, use notebook output summaries to inspect previous execution, then run actual notebook tests separately if needed. A bounded table sample is not an exhaustive dataset audit.

## Continuity, optional intelligence and diagnostics

`save_task_snapshot` stores a strict task goal, inspected files, verification, decisions and remaining work; `load_task_snapshot` restores that evidence. It does not store arbitrary prompts or private reasoning. `workspace_snapshot` and `workspace_events` report bounded workspace state and changes. A snapshot is not a backup.

`code_intelligence_status` distinguishes built-in analysis from configured CodeGraph/LSP providers. `codegraph_sync` is for an existing index; CodexPro does not silently install an absent provider. Provider readiness is distinct from permission to synchronize the index; read-only sessions can report a healthy provider. A stale or missing index does not mean source files are absent. Use direct reads when coverage is incomplete.

Codex session tools are local history readers, not controls for a live agent. Metadata mode lists sessions; read mode permits bounded transcript/search access. Confirm the selected session and current repository state separately.

For diagnosis, compare `server_config` (effective runtime settings), `tool_surface_diagnostics` (advertised vs expected tools), `effective_policy` (workspace restrictions), `connection_diagnostics` (transport lifecycle) and `codexpro_self_test` (environment checks). `activity_log` is per-workspace evidence; `local_telemetry` reports aggregate metrics. None substitutes for actual command/check evidence.

## Optional capabilities

- CodeGraph and LSP provide additional code intelligence; normal file search remains available without them.
- Codex session access can expose metadata or readable history when enabled.
- Artifact export, Goals, Git push, unrestricted environment inheritance and local-service probing are separately gated.
- Bash supports automatic, compact and full transcripts. The per-call override changes presentation, not execution.
- Selected tools provide rich cards; rendering and retention are controlled by the MCP client.
- Docker execution is optional and bounded to supported workspace-process operations. In the development candidate, detached Goal and verification-job start/resume are host-only and unavailable under Docker selection; existing record inspection and cancellation remain subject to their ordinary gates.
- Enable only needed capabilities. The launcher supports `--analysis on|off` (on by default) and `--codegraph`, `--lsp`, `--artifact-export`, `--goals`, `--allow-git-push`, `--local-service-probe` and `--inherit-env` with explicit on/off values. The latter options default off unless configured. The tool surface and effective policy still apply.
- [Testing Labs](docs/testing-labs.md) provide bounded counterfactual test variants and reproducible offline contract fixtures; they do not replace real project tests.

## Resource limits

These are default server ceilings, not a promise that every tool returns that much data. The selected tool, client schema, workspace policy and runtime configuration may impose smaller limits. Byte counts below are decimal.

| Environment variable | Default | Applies to |
| --- | ---: | --- |
| `CODEXPRO_MAX_READ_BYTES` | 180,000 | Text reads |
| `CODEXPRO_MAX_WRITE_BYTES` | 1,000,000 | Individual file writes |
| `CODEXPRO_MAX_SEARCH_RESULTS` | 200 | Search results |
| `CODEXPRO_MAX_OUTPUT_BYTES` | 120,000 | Retained Bash response |
| `CODEXPRO_MAX_BASH_OBSERVED_OUTPUT_BYTES` | 16,000,000 | Runaway output termination ceiling |
| `CODEXPRO_MAX_BASH_TIMEOUT_MS` | 600,000 | Bash timeout cap; configurable up to 900,000 ms |
| `CODEXPRO_MAX_WORKSPACE_PROCESSES` | 8 | Concurrent managed processes |
| `CODEXPRO_MAX_PROCESS_OUTPUT_BYTES` | 2,000,000 | Retained managed-process output |
| `CODEXPRO_MAX_OPERATION_FILES` | 128 | Transaction file ceiling |
| `CODEXPRO_MAX_OPERATION_BYTES` | 20,000,000 | Transaction byte ceiling |
| `CODEXPRO_MAX_IMPORT_BYTES` / `CODEXPRO_MAX_EXPORT_BYTES` | 5,000,000 each | Attachment import / resource export |
| `CODEXPRO_MAX_ARCHIVE_ENTRIES` | 1,024 | ZIP inventory |
| `CODEXPRO_MAX_ARCHIVE_EXPANDED_BYTES` | 100,000,000 | ZIP extraction ceiling |
| `CODEXPRO_MAX_DOCUMENT_BYTES` | 20,000,000 | Document input |

See `config.example.env` for operator configuration examples; `server_config` and `effective_policy` report the running values. The source defaults live in `src/config.ts`. Prefer narrow requests and output cursors over raising limits indiscriminately.

## Guides

[Setup](GETTING_STARTED.md) · [Task workflows](docs/usage-workflows.md) · [Workspace policy](docs/workspace-policy.md) · [Testing Labs](docs/testing-labs.md) · [Checkpoints](docs/checkpoints.md) · [Hooks](docs/hooks.md) · [Activity log](docs/activity-log.md)
