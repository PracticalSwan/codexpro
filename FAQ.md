# Frequently asked questions

[中文](FAQ_ZH.md) · [Getting started](GETTING_STARTED.md)

## Can my ChatGPT account use CodexPro?

You need custom MCP support and the permissions required by your task. Account, workspace, client and model support can differ. Check your current settings and [OpenAI's connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt). CodexPro does not unlock models or bypass usage limits. For a chat without tools, see the context-export workflow in [Advanced workflows](docs/usage-workflows.md).

## Why can't ChatGPT connect?

Run `codexpro doctor` and `codexpro status`. Check that the runtime is running, the Tunnel ID matches the ChatGPT workspace and the restricted runtime key is available. Keep CSP enabled.

For HTTP fallbacks, use `codexpro connection-test --root /path/to/repo`. It disables mutation and shell tools. No MCP request in the terminal indicates a reachability problem; HTTP 401 indicates authentication failure; a 2xx response indicates the endpoint responded. Quick Cloudflare URLs change on restart. A ChatGPT UI error before requests reach CodexPro must be resolved in ChatGPT.

## Why did a permitted image fail to appear?

Use the explicit workspace ID and inspect effective policy, the file format and size. Wait for a screenshot to finish writing. The default image limit is at most 2 MB; an explicit override permits up to 6 MB of raw image data, subject to connector-side limits. A metadata-only response does not establish image visibility. Never bypass a legitimate denial. Report a sanitized error and use a non-sensitive fixture to distinguish file, transport and client-rendering problems.

## Can I reuse a connection or run several projects?

Yes. Save the same OpenAI Tunnel ID and project profile; run `codexpro start` each time. Prefer one runtime with multiple allowed roots. Separate simultaneous runtimes require distinct tunnel identities and ports. See [multi-project setup](GETTING_STARTED.md#multiple-projects).

## Why is a workspace or tool unavailable?

For a root outside the allowed roots, add the specific root in settings and manually start with the updated profile. For an unknown `workspace_id`, reopen the workspace. Use `server_config`, `tool_surface_diagnostics` and `effective_policy` to inspect permissions and modes.

## What happens when a tunnel disconnects?

The launcher may recover an exited or persistently unhealthy tunnel-client child without restarting the local MCP runtime. Transport remains unavailable until readiness succeeds. Check `codexpro status` and `connection_diagnostics` if recovery fails.

## Which Node.js versions are supported, and how do I upgrade an old installation?

Node.js 22 or newer is required; use a maintained LTS release (patched Node.js 24 LTS recommended). Node.js 20 and earlier are unsupported. [GitHub Latest](https://github.com/PracticalSwan/codexpro/releases/latest) points to the qualified stable release. Old updaters (v0.35.3 and earlier) can install an incompatible package because they do not enforce engines. Disable legacy auto-update before starting on an unsupported engine, upgrade Node first and install the verified package manually with `--engine-strict=true --force=false`. If an old updater already replaced the package, upgrade Node and reinstall. The newer updater checks compatibility before and during installation. See the step-by-step [Node compatibility migration](GETTING_STARTED.md#nodejs-compatibility-migration).

## Why does a package update not change the running server?

The installed CLI version, saved profile and active runtime are separate. Inspect `codexpro --version`, `codexpro status` and the connected `server_config` build identity. Updating settings or replacing a package does not prove the current process changed. Stop the intended runtime only when authorized, then manually start the correct installation. See [runtime lifecycle](GETTING_STARTED.md#runtime-and-profile-lifecycle).

## What if a tool call times out or the client disconnects?

Do not assume the operation failed or automatically rerun it. Reopen the correct workspace, inspect the recorded operation/job/process state and actual files or remote side effects, then resume only where supported. For long checks use a durable job; for a long single command use a managed process. See [long-running workflows](docs/usage-workflows.md#long-running-work-and-recovery).

## Why are previous Bash outputs not visible?

ChatGPT controls activity grouping and retention. Request `transcript: "full"` when detailed retained output matters. The override changes presentation, not execution; inspect existing structured output before rerunning. See [Bash transcripts](docs/usage-workflows.md#bash-transcript-selection).

## Which Bash runs on Windows?

Auto prefers Git for Windows; it never silently selects WSL. Use `--bash-runtime native-bash` or explicitly opt into `--bash-runtime wsl`. `--bash-executable` and `--git-executable` override executable paths. Check `codexpro_self_test` for the actual toolchain. For long inline scripts, see [Bash command limits](docs/usage-workflows.md#bash-transcript-selection).

## Why does search still work without Ripgrep?

The server uses a bounded JavaScript fallback. It supports literal and JavaScript regular-expression queries; some Ripgrep-specific patterns behave differently. Install or expose Ripgrep in the actual launcher environment if needed, then verify the selected backend. An unavailable optional index does not prevent direct reads. See [file access and search](FEATURES.md#file-access-and-search).

## Can it attach to a live Codex conversation?

No. Opt-in `--codex-sessions metadata` lists local history; `read` allows bounded transcript reads. `--bash-session main --require-bash-session` requires a matching local shell label, not a Codex conversation ID. Use `--no-bash` to disable shell tools.

## Can I import attachments or inspect large screenshots?

In workspace-write mode `import_file` accepts supported ChatGPT file references with `download_url` and `file_id`, not arbitrary URLs. `view_image` supports PNG/JPEG/GIF/WebP with an explicit `max_bytes` up to 6,000,000. It does not resize images.

## How do I prevent overlapping edits?

Use SHA-256 preconditions on writes/edits and separate worktrees for substantial concurrent work. Reconcile interrupted operation receipts before retrying. See [Advanced workflows](docs/usage-workflows.md).

## How do I manage hooks?

v0.36.1 provides **Settings > Hooks** shortcuts and local `codexpro hooks project status|init|add|enable|disable` commands. Add hooks with an executable, argument array and lifecycle event; creating or modifying configuration never grants trust. Review the script and exact fingerprint before enabling. Disable without deleting the configuration. The existing `codexpro trust hooks` and `codexpro hooks staged-commit` commands remain supported. See [Hooks](docs/hooks.md) for details and the limits of hook trust.

## Why does secret scanning block an edit?

It detects newly introduced or duplicated secret-like values, distinguishes unchanged legacy matches, and reports categories and lines without exposing values. It is heuristic; review staged changes before publication.

## Where are settings stored?

By default under `~/.codexpro`: profiles in `profiles/` and runtime records in `runtime/`. `CODEXPRO_HOME` overrides the location. Use `codexpro settings` or `codexpro profiles list` to inspect settings; secrets are masked.

## How do I stop, update or troubleshoot an interrupted handoff?

Use `codexpro stop` for the verified workspace runtime. See [updates](GETTING_STARTED.md#update-or-build-from-source) and [handoff workflows](docs/usage-workflows.md#handoff-workflows). Never blindly retry a handoff with ambiguous external effects.

## How do I uninstall or reinstall?

Verify the global Node environment and ownership of all running instances; stop only the intended runtime, then uninstall codexpro-full using npm. Preserve saved profiles, trust and credentials unless separately reviewed. See [uninstall or reinstall](GETTING_STARTED.md#uninstall-or-reinstall).

## Is this safe for production?

CodexPro is a local development bridge, not an OS sandbox or a shared production authorization system. Read [Security](SECURITY.md) before granting Full Bash or exposing a public HTTP fallback.

Release changes are recorded in [CHANGELOG.md](CHANGELOG.md).
