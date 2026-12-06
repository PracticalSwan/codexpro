# CodexPro Full — Feature Guide

CodexPro Full is PracticalSwan's independently maintained CodexPro fork. It keeps the `codexpro` CLI and MCP compatibility while adding the 0.31–0.33 agentic, continuity, safety, code-intelligence, artifact, and Durable Goal features. The release package is `codexpro-full`; installing it still provides the `codexpro` CLI.

**Release line: 0.35.1.** Includes Testing Labs, global AGENTS discovery, startup auto-update, Full Access accident guards, Auto Bash transcripts and expanded macOS support. Previous runtime ownership, permissions, bounded output, and manual startup remain.

> Repository: `https://github.com/PracticalSwan/codexpro`
> Upstream lineage: `https://github.com/rebel0789/codexpro`

Feature availability depends on the active profile. Use `server_config` and `tool_surface_diagnostics` first when you need to know what the current ChatGPT session can actually call.

## v0.34.1 reliability improvements

- **Baseline-aware secret scanning:** safe edits to files with unchanged legacy matches proceed; newly introduced or duplicated secret-like values remain blocked with safe category/line diagnostics.
- **Image delivery:** native PNG/JPEG/GIF/WebP MCP images retain dimensions and SHA-256, with a 6 MB explicit `max_bytes` ceiling for larger screenshots.
- **Recovery and observation:** optional `workspace_snapshot.include_recovery` summarizes prior operations/jobs without replay; `read_codex_session.observation` returns bounded page counts labeled transcript-only evidence.
- **Verification provenance:** synchronous checks and structured verification jobs include Git source identity and a current-state freshness indicator, with incomplete/untracked coverage labeled unknown.

## Testing Labs (0.35.0)

- **Counterfactual Test Lab:** test explicit source replacements in independent temporary snapshots, with a passing baseline, trusted existing tests, and conservative outcome classification.
- **Offline Contract Lab:** deterministic synthetic JSON and HTTP-error scenarios from a supported JSON Schema subset or OpenAPI 3.1 JSON response. No network or persistent service.
- Full mode; local CLI: `codexpro labs`. See [examples, safety and limits](docs/testing-labs.md).

## Tool routing and Full Access safety (0.35.0)

- Mode-aware MCP instructions recommend relevant specialist inspection, verification, recovery and publication tools, not a mandatory tool quota.
- Full Access retains unrestricted trusted program execution but rejects selected direct destructive shell/Git commands. `scratch_artifact` creates and removes only live-receipt-owned disposable directories using bounded identity-validated enumeration. See [Security](SECURITY.md) and [Advanced workflows](docs/usage-workflows.md).
- CI covers Windows, Linux, and Apple Silicon/Intel macOS, including isolated macOS package installation. Hosted tests do not establish live authenticated tunnel behavior on a personal Mac.

### Bash transcripts

`auto` is the default (compact success, expanded failure). The Bash tool accepts an optional `transcript` override of `auto`, `compact`, or `full` for a single command. Retained, redacted structured stdout/stderr are available in all modes. The override does not execute a command again or change saved settings.

## Quick start

From an installed build:

```bash
cd /path/to/your/repo
codexpro start
```

In ChatGPT:

```text
Use CodexPro. Call server_config, then open_current_workspace with include_tree=false.
Inspect the relevant files, make only the requested changes, verify them, and show the final diff.
```

For cross-session workspace targeting, keep the returned `workspace_id` and pass it explicitly. Implicit selection is intentionally MCP-session-local.

## 1. Connection, profiles, and workspaces

| Capability | Main tools / commands | How to use it |
| --- | --- | --- |
| Runtime configuration | `server_config` | Check version, modes, capability gates, limits, and sanitized runtime state. |
| Workspace open | `open_current_workspace`, `open_workspace` | Open the launch repo or another explicitly allowed root. |
| Workspace list | `list_workspaces` | See allowed/open workspace identities without reading arbitrary paths. |
| Workspace snapshot | `workspace_snapshot` | Get a bounded project summary, Git state, important files, and recent commits. |
| Multi-project profiles | `codexpro settings set --project ...` | Allow several known projects through one connector. |
| Stable saved profiles | `codexpro setup`, `codexpro settings` | Save tunnel, port, modes, capabilities, and non-secret defaults for later starts. |
| Connection test | `codexpro connection-test` | Diagnose whether ChatGPT requests reach the local MCP server without enabling mutation tools. |
| Health check | `codexpro doctor` | Check Node/build/profile/port/tunnel prerequisites before connecting. |
| Runtime/build provenance | `codexpro status`, `codexpro --version --verbose` | Read current owned-runtime state and package/source revision without start/restart authority. |
| Profile inspection | `codexpro profiles list|show` | Read saved next-launch settings with secrets masked; `--current` selects the current workspace. |

## 2. Capability and safety gates

CodexPro exposes tools according to the active configuration and optional `.codexpro-policy.json`.

| Gate | Typical values | Effect |
| --- | --- | --- |
| Tool mode | `minimal`, `standard`, `full` | Controls how much of the MCP toolbox is advertised. |
| MCP compatibility | SDK v2 / legacy protocol | Uses the stable split MCP v2 packages, but defaults to the 2025 protocol era; interactive `ask` and Tasks stay disabled until separately verified client capabilities exist. |
| Write mode | `off`, `handoff`, `workspace` | Controls direct workspace mutation. |
| Bash mode | `off`, `safe`, `full` | Removes Bash entirely, allows restricted verification, or permits trusted full shell use. |
| Windows Bash runtime — **0.33.0** | `auto`, `native-bash`, `wsl` | `auto` prefers Git for Windows and never silently selects WSL; explicit WSL uses `wsl.exe --exec bash -lc`. Optional Bash/Git executable overrides keep the toolchain association explicit. |
| Long-running work | Processes, verification jobs, resumable batches and Durable Goals | Keep independent operational timeouts and cancellation without an artificial MCP-call countdown. |
| Analysis | on/off | Enables built-in repository analysis. |
| Codex sessions | `off`, `metadata`, `read` | Controls local Codex history discovery and bounded transcript reads. |
| Artifact export | on/off | Controls `export_file`. |
| Durable Goals | on/off | Controls the Goal lifecycle tools. |
| CodeGraph | on/off | Enables the optional CodeGraph provider and, when writable, explicit sync. |
| LSP | on/off | Enables an explicitly configured language-server adapter. |
| Git push | on/off | Controls whether `git_push` exists at all. No force-push interface exists. |
| Environment inheritance | on/off | Controls whether unrestricted parent environment inheritance is allowed. |
| Local service probe | off by default; Full-only when enabled | Allows one bounded loopback HTTP GET/HEAD observation; no credentials, redirects, proxies, or arbitrary hosts. |

Use `effective_policy` to see how a workspace policy tightens the global/profile configuration. Workspace policy can reduce authority; it cannot widen it.

## 3. File, tree, image, and search tools

| Capability | Tools | Example |
| --- | --- | --- |
| Directory tree | `tree` | "Show `src` to depth 2." |
| Single file read | `read` | "Read `src/server.ts` around the tool-mode logic." |
| Batch reads | `read_many` | "Read `package.json`, `README.md`, and `AGENTS.md` together." |
| Text search | `search` | "Find references to `workspace_events`." |
| Batch search | `search_many` | "Search for `Goal`, `CodeGraph`, and `git_push` in one call." |
| Fuzzy file finding | `find_files` | "Find files related to workspace policy." |
| Image inspection | `view_image` | "Open the screenshot under `docs/evidence`." |
| Repository analysis | `inspect_workspace` | "Map the main source/test/config areas and important declarations." |

Search falls back to a bounded Node implementation when ripgrep is unavailable.

## 4. Context and instruction gathering

| Capability | Tools | How to use it |
| --- | --- | --- |
| Ranked task context | `gather_context` | Give a target file/symbol and ask for only the context needed to work on it. |
| Path instructions | `instructions_for_path` | Resolve global, root and nested `AGENTS.md` guidance for a guarded target path. |
| Skill discovery | `codexpro_inventory`, `load_skill` | Discover/load local skills only when the task needs them. |
| Project context bundle | `codex_context` | Get bounded global and project instructions, handoff state, and Git context. |
| Pro context export | `export_pro_context` | Create a durable context bundle for a model/chat surface that cannot call MCP tools. |

## 5. Safe file mutation

Direct source mutation requires `writeMode=workspace`.

| Capability | Tools | Safety behavior |
| --- | --- | --- |
| Write file | `write` | Workspace-contained writes with optional expected SHA-256 and durable operation receipt. |
| Exact edit | `edit` | Exact replacement with the same path/secret/stale-write guards. |
| Patch | `apply_patch` | Guarded unified-diff application scoped to the selected workspace. |
| Attachment import | `import_file` | Imports ChatGPT Apps SDK file references from approved HTTPS hosts only. |

Sensitive paths such as `.git`, `.env*`, private keys, dependency directories, and configured blocked globs remain protected.


## 6. Durable operations and transactional changes

State-changing tools can return durable `op_*` receipts and accept idempotency keys.

| Capability | Tools | How to use it |
| --- | --- | --- |
| Recover operation state | `operation_status` | Query an `op_*` after a lost/uncertain MCP response. |
| Prepare transaction | `prepare_change_set` | Build a SHA-guarded multi-file change set. |
| Apply transaction | `apply_change_set` | Apply the prepared set only if preconditions still match. |
| Safe revert | `revert_operation` | Revert a supported operation while its in-memory preimages remain available. |
| Durable touched-file rollback | `restore_checkpoint` | Restore a `chk_*` returned by `write`, `edit`, `apply_patch`, or `apply_change_set` only when later user edits have not made it stale. |

This is useful when a ChatGPT request may be retried or when several files must change as one guarded unit.

## 7. Bash, long-running processes, and verification

| Capability | Tools | How to use it |
| --- | --- | --- |
| One-shot shell | `bash` | Run a focused build/test/inspection command allowed by the active Bash mode. |
| Start process | `start_workspace_process` | Start a workspace-owned long-running command and keep the returned `proc_*`. |
| Process state | `workspace_process_status` | Check the same `proc_*` on a later MCP call. |
| Incremental output | `read_workspace_process_output` | Read bounded output with a cursor; later reads continue instead of replaying everything. |
| Stop process | `stop_workspace_process` | Stop the workspace-owned process deterministically. |
| Discover/run checks | `run_checks` | Run trusted project scripts/checks and receive structured test results. |
| Change-aware verification | `verify_changes` | Select checks from changed paths and return bounded deterministic repair evidence for pass/fail/not-run outcomes. |
| Async trusted checks | `start_checks` | Start selected discovered checks as a durable `job_*` and return immediately; no arbitrary command input is accepted. |
| Async change verification | `start_verification` | Reuse the same selection/parsing/repair semantics as `verify_changes`, with per-check durable checkpoints and resumable execution. |
| Durable structured jobs | `job_status`, `list_jobs`, `read_job_output` | Poll persistent registered structured work without waiting for completion; output is redacted, bounded, and cursor-based. |
| Job control | `cancel_job`, `resume_job` | Cancel only verified CodexPro-owned workers or resume a producer-declared resumable job. There is no generic arbitrary-command job launcher. |

Structured check failure locations are normalized to workspace-relative paths before verification repair evidence is synthesized; out-of-workspace failure locations are omitted rather than exposed as likely repair paths.

`proc_*` handles are process-runtime state, so they survive separate ChatGPT HTTP/MCP calls while the CodexPro runtime remains alive.

Optional Docker execution is selected only with `CODEXPRO_EXECUTION_BACKEND=docker` plus an already-local `CODEXPRO_DOCKER_IMAGE`. Host remains the default. Docker mode keeps existing Bash authorization and PathGuard checks, mounts only the selected workspace at `/workspace`, disables networking, bounds memory/CPU/PIDs, passes no inherited host environment into the container, and never installs Docker or pulls/builds/logs into a registry. Explicit Docker selection fails closed when the daemon or configured local image is unavailable; it does not fall back to host execution.

Current support status: Stage A (one-shot Bash and workspace processes) is live-verified on Windows Docker Desktop. Durable Goal tasks remain host-only because the detached-worktree compatibility probe cannot provide required Git metadata without mounting repository state outside the selected worktree. Linux host support is not advertised until a real Linux-host live validation is completed.

## 8. Workspace continuity

| Capability | Tools | How to use it |
| --- | --- | --- |
| Workspace event cursor | `workspace_events` | Take an `evt_*` baseline, then request later create/edit/delete/rename deltas. |
| Task checkpoint | `save_task_snapshot` | Store bounded task facts, inspected files, decisions, verification, and remaining work. |
| Task restore | `load_task_snapshot` | Load the saved checkpoint in a later call/session. |
| Resumable analysis batch | `gather_context`, `inspect_workspace` | Expensive foreground analysis may return `complete=false` plus opaque `batch_*`; repeat the same request with `continuation_token`. No work runs between calls, source/request drift fails stale, and private cursor state stores bounded identifiers/hashes rather than source bodies. |

Allowed hidden workspace paths participate in event snapshots; blocked paths still remain excluded.

## 9. Git and repository intelligence

Read-only Git tools are available in full mode; write tools also require workspace write mode.

| Capability | Tools | How to use it |
| --- | --- | --- |
| Current state | `git_status`, `git_diff`, `show_changes` | Inspect changes and review final diffs. |
| History | `git_history`, `git_show` | Read bounded commit history and revision content. |
| Blame | `git_blame` | Request a bounded line range, e.g. `max_lines=5`. |
| Package graph | `package_graph` | Detect package boundaries and dependency edges. |
| Change impact | `change_impact` | Find likely affected code/tests for selected changes. |
| Preflight | `preflight_changes` | Scan intended changes for safety/release issues. |
| Explicit staging | `git_stage` | Stage only named paths. |
| Guarded commit | `git_commit` | Commit only when expected branch/HEAD/staged-set guards match. |
| Optional push | `git_push` | Appears only when `allowGitPush=true`; there is no force-push path. |

For a practical Full Access profile with `allowGitPush=false`, `git_push` is intentionally absent.

An optional user-global staged-commit safety hook can be enabled with `codexpro hooks staged-commit enable`. It is off by default, covers every current/future workspace for that user, invokes the packaged staged-commit gate before `git_commit`, fails closed, and does not auto-trust other project hooks.

`show_changes` review checkpoints are MCP-session-local. Untracked directories are fingerprinted with bounded traversal, and safe small text files can be represented by bounded redacted synthetic diffs so untracked child edits are reviewable without expanding an entire untracked tree through Git.

## 10. Code intelligence

CodexPro always has built-in lexical/repository analysis. Optional providers add deeper structure.

| Capability | Tools / provider | How to use it |
| --- | --- | --- |
| Built-in analysis | `inspect_workspace`, `search`, `find_files`, `gather_context` | Works without an external index. |
| Provider status | `code_intelligence_status` | Check CodeGraph/LSP availability and freshness. |
| CodeGraph queries | routed through `search`/context tools | Ask for a symbol/structural query when CodeGraph is enabled. |
| CodeGraph sync | `codegraph_sync` | Run only when the index is stale and explicit sync is appropriate. |
| LSP adapter | optional | Available only when explicitly configured and enabled. |

CodexPro 0.32.4 supports CodeGraph 1.6.x, including Windows npm-shim execution without generic shell interpolation. Provider readiness is workspace-specific: an installed but uninitialized CodeGraph workspace is reported unavailable, while built-in analysis remains usable without that index.

## 11. Codex session navigation

When `codexSessions=read`:

| Capability | Tools | How to use it |
| --- | --- | --- |
| List sessions | `codex_sessions` | Find local Codex sessions relevant to a workspace. |
| Read bounded session | `read_codex_session` | Read a bounded portion of a selected local JSONL session. |
| Search session | `search_codex_session` | Search a large transcript and receive stable byte anchors. |
| Read around anchor | `read_codex_session_around` | Retrieve a small context window around a search match. |

These are read-only history tools. They do not attach to or control a live Codex conversation.

## 12. Archive, document, and artifact I/O

| Capability | Tools | How to use it |
| --- | --- | --- |
| Archive inspection | `inspect_archive` | List bounded ZIP metadata without extraction. |
| Transactional extraction | `extract_archive` | Extract a safe archive into a new contained destination. |
| Traversal protection | archive tools | `../` / absolute escape entries are rejected. |
| Document inspection | `read_document` | Extract bounded text/metadata from PDF and OOXML documents without executing Office. |
| Artifact export | `export_file` | Export a workspace file as an opaque `codexpro-export://...` embedded resource. |

Artifact export intentionally avoids making a raw local path the user-facing resource identity.

## 12a. Structured project evidence

| Capability | Tools | Boundary |
| --- | --- | --- |
| Notebook inspection | `read_notebook` | Reads bounded `.ipynb` metadata, selected cells, and redacted output summaries without a kernel or execution. |
| Dataset/table inspection | `inspect_table` | Parses bounded CSV/TSV/JSONL/NDJSON rows for schema, null/type/numeric summaries, malformed counts, and deterministic samples. No dataframe or SQL runtime is introduced. |
| Installed dependency reality | `inspect_dependency` | Reports exact workspace-local declared Node dependency metadata, entrypoints, README, and optional bounded symbol evidence. It does not install, import, execute, fetch, or relax generic `node_modules` blocking. |
| Workspace briefing | `workspace_snapshot.briefing` | Combines existing Git, instruction, project, trusted-check, durable-work, and capability evidence; it never probes services or scans dependencies automatically. |
| Verification failure context | `verify_changes.failure_context` | Adds bounded failure locations, related tests, context paths, and redacted reproduction commands to existing verification results. No autonomous repair loop runs. |

These readers are synchronous and read-only. They preserve the ordinary PathGuard, policy, redaction, and output-budget gates.

## 13. Durable Goals

Durable Goals are the highest-level 0.32 orchestration feature. They require Goals enabled, workspace writes, Bash, Git, and supported local Goal storage.

Lifecycle:

```text
propose_goal
→ approve_goal
-> start_goal
-> awaiting_review
→ review_goal
-> awaiting_projection
-> project_goal
```

Management tools:

```text
goal_status
list_goals
pause_goal
resume_goal
cancel_goal
```

Key properties:

- bounded DAG dependency scheduling
- detached Git-worktree execution
- Goal state that survives the initiating MCP connection
- `isolation_active` reflects whether the retained Goal worktree still exists; after successful projection cleanup it reports `false` while durable provenance metadata remains available
- exact proposal/review fingerprints
- explicit projection authorization with `authorize=true`
- source HEAD/state guards before projection
- no automatic commit
- no automatic push
- no automatic merge, deploy, publish, or upload

Use Goals for multi-step local tasks that need durable execution and an explicit human/agent review boundary before changes reach the source workspace.

## 14. Handoff and local executor workflows

Handoff mode is for planning when ChatGPT should not directly edit source.

| Capability | Tools / CLI | How to use it |
| --- | --- | --- |
| Read handoff | `read_handoff` | Read `.ai-bridge/current-plan.md` and related bounded state. |
| Wait for handoff | `wait_for_handoff` | Wait for a handoff/status update. |
| Write agent handoff | `handoff_to_agent`, `handoff_to_codex` | Save a bounded plan/status handoff without remotely executing the local agent. |
| Execute locally | `codexpro execute-handoff` | User-started terminal execution of the saved plan. |
| Remote mutation guard — **0.33.0** | `--allow-remote-mutations` | Standard `git` / `gh` remote mutations are blocked and inherited GitHub tokens removed by default; opt in only for an explicitly authorized remote side effect. |
| Interruption recovery — **0.33.0** | receipt + `wait_for_handoff` | Records parent/child PIDs, distinguishes `interrupting`, `interrupted`, and stale `orphaned` runs, and requires reconciliation before retrying ambiguous material side effects. |
| Watch locally | `codexpro watch-handoff` | User-started watcher for new handoff plan hashes. |
| Bounded loop | `codexpro loop-handoff` | User-started execute/review loop with explicit commands and iteration limits. |

The executor/watch/loop commands remain local CLI features; they are not exposed as unrestricted remote MCP execution.

## 15. Diagnostics, telemetry, and self-test

| Capability | Tools | How to use it |
| --- | --- | --- |
| Connection diagnostics | `connection_diagnostics` | Check current MCP/HTTP health while retaining bounded historical failure counters. `active_sessions` is the retained transport count and may include recently closed clients until deletion/TTL pruning. In **0.33.0 and later**, HTTP transport events also carry bounded correlation IDs/authentication-failure counts, and diagnostic reports label absolute paths by default unless trusted local debugging sets `CODEXPRO_EXPOSE_ABSOLUTE_PATHS=1`. |
| Tool-surface diagnostics | `tool_surface_diagnostics` | Compare expected vs registered tools for the current gates. |
| Local telemetry | `local_telemetry` | Inspect bounded tool timing/count/error metadata without prompts/source contents. |
| Activity/evidence ledger | `activity_log` | Read bounded sanitized per-workspace evidence. Ledger reads are observational and do not append themselves. |
| Self-test | `codexpro_self_test` | Run read-only runtime/security/toolchain checks; optional write probe is separate. |
| Authenticated local control page | local browser UI | Inspect status and save non-secret next-run profile settings. Tokens stay hidden. |

## 16. ChatGPT cards and UI

Global npm installations in the 0.35.0 support default-on startup auto-update. Only strictly newer stable releases from the canonical GitHub repository are eligible; SHA-256 is verified before installation. Active or uncertain runtime ownership defers replacement. Disable per user with `codexpro settings user-default --auto-update off` or skip one launch with `codexpro start --auto-update off`. No background updater or automatic service restart; after installation, start manually again.

Tool cards are enabled by default for normal runtimes. Disable them if your MCP client does not render cards:

```bash
codexpro start --tool-cards off
```

They provide compact UI for selected high-signal results: workspace, Git, changes, runtime self-test, connection/tool availability, trusted checks, verification jobs, operation receipts, pre-commit findings and both Testing Labs. Since 0.35.1 (v13), Bash and raw reads/searches stay data-first. Auto/Compact/Full text and structured transcripts are preserved. ChatGPT controls native activity grouping and card retention. Job cards are snapshots, not live polling; test discovery, stale evidence, failed checks and synthetic fixtures are explicitly distinguished from successful verification.

## 17. Tunnels and remote connection options

CodexPro's primary ChatGPT transport is OpenAI Secure MCP Tunnel. The launcher supervises the official `tunnel-client`, keeps the local MCP server on loopback with CodexPro bearer authentication intact, injects that bearer value through an environment reference rather than argv, and requires tunnel-client `/readyz` before reporting ready. In **0.32.4 and later**, CodexPro aligns tunnel-client response forwarding with its own bounded tool-call window (60-minute maximum plus a five-minute transport margin) and heartbeats the tunnel after startup; persistent readiness failure restarts only the tunnel-client child with bounded backoff while the local MCP server and runtime generation remain stable.

```text
OpenAI Secure MCP Tunnel (default for new/no-profile start)
ngrok stable dev domain (HTTP fallback)
Cloudflare quick tunnel (HTTP fallback)
Cloudflare named tunnel (HTTP fallback)
Tailscale Funnel (HTTP fallback)
local-only HTTP
```

Common commands:

```bash
codexpro start
codexpro openai --openai-tunnel-id tunnel_0123456789abcdef0123456789abcdef
codexpro ngrok --hostname your-name.ngrok-free.dev
codexpro start --tunnel cloudflare
codexpro stable --hostname codexpro.example.com --tunnel-name codexpro
codexpro tailscale --hostname your-device.your-tailnet.ts.net
codexpro start --tunnel none
```

The OpenAI runtime key may be stored locally through the masked `codexpro openai-key save` flow in CodexPro's protected per-user secret file, or supplied for one session through `CONTROL_PLANE_API_KEY` (with the official client's `OPENAI_API_KEY` fallback). It is never written to workspace profiles. Public/non-loopback HTTP fallback use should keep CodexPro authentication enabled.

## 18. Practical Full Access profile

A strong local trusted-repo profile typically uses:

```text
mode = agent
toolMode = full
writeMode = workspace
bashMode = full
analysisEnabled = true
codexSessions = read
artifactExportEnabled = true
goalsEnabled = true
codeGraphEnabled = true
lspEnabled = false unless configured
allowGitPush = false
inheritEnv = false
authentication = enabled
```

This exposes the broad toolbox while keeping remote Git publication and unrestricted environment inheritance disabled.

## 19. What CodexPro Full does not do

CodexPro Full is still a local developer bridge. It does not:

- provide or proxy models
- bypass ChatGPT/Codex/OpenAI limits
- pool accounts
- act as an OS sandbox
- silently widen workspace access
- force-push
- auto-commit/push/merge Goal results
- expose authentication tokens through normal diagnostics
- treat local Codex history as hidden ChatGPT memory

## Feature discovery rule

The definitive live answer is always the running server, not a static document:

```text
server_config
→ tool_surface_diagnostics
→ effective_policy
```

Those three calls tell you the actual version, enabled gates, registered tools, and workspace-specific restrictions for the current session.

## Context Selection v2

`gather_context` supports task, symbol, and change strategies under a hard byte ceiling with bounded scores/reasons, advisory token estimates, and per-workspace runtime caching. Change strategy follows analyzer relationships in both directions so directly dependent tests do not depend on filename-stem heuristics. `prepare_subtask_context` returns the same evidence as data only and never launches a model or process.
