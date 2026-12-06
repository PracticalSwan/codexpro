# Features

CodexPro exposes MCP tools according to the running configuration and workspace policy. Inspect `server_config`, `tool_surface_diagnostics` and `effective_policy` before relying on a capability.

## Access modes

| Setting | Options |
| --- | --- |
| Tool surface (`--tool-mode`) | `minimal`, `standard` (default), `full` |
| Write mode (`--write`) | `workspace`, `handoff`, `off` |
| Bash mode (`--bash`) | `safe`, `full`, `off` |
| Workflow (`--mode`) | `agent`, `handoff`, `pro` |

Minimal covers core inspection, edits and checks; Standard adds structured context, processes and verification; Full adds advanced Git, workspace and optional tools.

Tool availability depends on the selected mode, optional capabilities and effective policy. Full Bash is trusted host execution, not an OS sandbox. See [Security](SECURITY.md).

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
| Goals | [Durable Goal lifecycle](docs/goals.md) |
| Handoffs | `handoff_to_agent`, `handoff_to_codex`, `read_handoff`, `wait_for_handoff`, `export_pro_context` |
| Diagnostics | `project_trust_status`, `connection_diagnostics`, `local_telemetry`, `activity_log`, `codexpro_self_test` |

## Optional capabilities

- CodeGraph and LSP provide additional code intelligence; normal file search remains available without them.
- Codex session access can expose metadata or readable history when enabled.
- Artifact export, Goals, Git push, unrestricted environment inheritance and local-service probing are separately gated.
- Bash supports automatic, compact and full transcripts. The per-call override changes presentation, not execution.
- Selected tools provide rich cards; rendering and retention are controlled by the MCP client.
- Docker execution is optional and bounded to supported workspace-process operations; Goals remain host-only.

## Guides

[Setup and CLI](GETTING_STARTED.md) · [Task workflows](docs/usage-workflows.md) · [Workspace policy](docs/workspace-policy.md) · [Testing Labs](docs/testing-labs.md) · [Checkpoints](docs/checkpoints.md) · [Hooks](docs/hooks.md) · [Activity log](docs/activity-log.md)
