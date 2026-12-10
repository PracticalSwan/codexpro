# Frequently asked questions

[中文](FAQ_ZH.md) · [Getting started](GETTING_STARTED.md)

## Installation and updates

### Can my ChatGPT account use CodexPro?

You need custom MCP access in your account and workspace. Check [OpenAI's connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt). CodexPro does not unlock models or bypass limits.

### Which Node.js versions are supported, and how do I upgrade an old installation?

Node.js 22+ is required; Node.js 24 LTS is recommended. Upgrade Node before launching an old automatic updater. Follow [migration steps](GETTING_STARTED.md#nodejs-compatibility-migration).

### Why does a package update not change the running server?

The installed package, saved profile and running instance are separate. Compare `codexpro --version`, `codexpro status` and `server_config`. Stop the intended instance and manually start it when you want to apply the change.

### How do I uninstall or reinstall?

Use the [uninstall guide](GETTING_STARTED.md#uninstall-or-reinstall) to identify and stop the correct instance and remove the global package. Preserve profiles, trust and credentials unless deliberately removing them.

## Connections and workspaces

### Why can't ChatGPT connect?

Run `codexpro doctor` and `codexpro status`. Confirm the Tunnel ID, intended workspace, runtime key and tunnel-client availability. Keep CSP enabled. For HTTP-specific failures, see [transport troubleshooting](DOMAIN_SETUP.md#verify-and-troubleshoot).

### Can I reuse a connection or run several projects?

Yes. Reuse the saved profile and tunnel ID. A runtime can allow multiple specific roots; separate simultaneous instances require distinct ports and tunnel IDs. See [multi-project setup](docs/usage-workflows.md#multiple-projects).

### Why is a workspace or tool unavailable?

Reopen the intended workspace if its ID is stale. Check `server_config`, `tool_surface_diagnostics` and `effective_policy`. Add only necessary roots or capabilities in settings, and manually relaunch when required.

### What is the difference between access profiles and Bash or tool modes?

In v0.37.0, `--access-profile` selects native access scope at manual launch. Full expands ordinary file access inside exact authorized workspace roots; Unrestricted also supports explicit host-directory scopes and descendant workspace selection. Both retain guarded Bash, workspace policy, protected paths and resource ceilings. Bash and tool modes remain independent; neither grants additional authority. See [access modes](FEATURES.md#access-modes) for version-specific options and boundaries.

### Can I remember Full or Unrestricted for a workspace?

v0.37.0 launch flags are one-off. v0.37.1 adds local `settings set --access-profile full` or `settings set --access-profile unrestricted` with explicit review of any additional scopes. Once saved, plain `codexpro start` restores the preference. A start flag overrides it once. Press `o` in the running launcher to open Status and Settings; ordinary preferences can be saved directly, and the access-profile section offers **Manage projects and access**, with independent cross-drive folder browsing, running-versus-saved root lists, an explicit import of launch-only roots, add/remove controls, and a local reviewed save. Saved project paths are restored on plain starts in the same primary workspace; the separate Unrestricted host-scope list applies only to that profile. The local editor also supports Bash runtime, Bash/Git executable paths and global automatic-update/default local-service-probe preferences. The guided local `settings access` menu remains available. The shared HTTP interface cannot itself grant expanded access. See [workspace and profile setup](docs/usage-workflows.md) for details; use a qualified build supporting this behavior; v0.37.1 has been withdrawn, and v0.37.2 remains a corrective candidate until published.

### What happens when a tunnel disconnects?

The launcher may recover the tunnel-client without replacing the MCP server. Check `codexpro status` and `connection_diagnostics`. A lost response does not mean the original operation failed.

## Using the tools

### What if a tool call times out or the client disconnects?

Check the operation receipt, job/process status and actual file or remote state before retrying. See [long-running work and recovery](docs/usage-workflows.md#long-running-work-and-recovery).

### Why are previous Bash outputs not visible?

ChatGPT controls activity grouping and retention. Use `transcript: "full"` when detailed retained output is needed; do not rerun commands simply to recover output. See [Bash transcripts](docs/usage-workflows.md#bash-transcript-selection).

### Which Bash runs on Windows?

Auto mode prefers Git for Windows; WSL is explicit. Check `codexpro doctor` or `codexpro_self_test`. See the [configuration reference](FEATURES.md#configuration-reference) for executable overrides.

### Why does search still work without Ripgrep?

A bounded JavaScript search fallback supports literal and JavaScript regex queries. Some Ripgrep-specific patterns differ. See [file access and search](FEATURES.md#file-access-and-search).

### Why did a permitted image fail to appear?

Check workspace ID, policy, file format and size, and wait for writing to finish. The default is at most 2 MB; `max_bytes` can request up to 6 MB of raw image bytes, subject to client limits. Never bypass a legitimate denial. Metadata alone does not prove the image rendered.

### Can I import attachments or inspect large screenshots?

`import_file` accepts supported ChatGPT file references, not arbitrary URLs. `view_image` supports PNG, JPEG, GIF and WebP without resizing. See [structured project evidence](FEATURES.md#structured-project-evidence).

### Can it attach to a live Codex conversation?

No. Optional Codex session tools read local history; they do not control an active agent. A Bash session label is not a Codex conversation ID. See [optional capabilities](FEATURES.md#optional-capabilities).

### How do I stop, update or troubleshoot an interrupted handoff?

Stop the intended runtime with `codexpro stop`. For handoff state, see [handoff workflows](docs/usage-workflows.md#handoff-workflows). Do not blindly repeat external side effects.

## Safety and settings

### How do I prevent overlapping edits?

Use SHA-256 preconditions and separate worktrees for substantial parallel work. Review existing receipts before retrying. See [editing workflow](docs/usage-workflows.md#inspect-edit-and-verify).

### How do I manage hooks?

Open **Settings > Hooks** for local-terminal shortcuts. Creating or editing hooks does not grant trust. Review scripts before enabling them. See [trusted project hooks](docs/hooks.md).

### Why does secret scanning block an edit?

It detects newly introduced or duplicated secret-like values without exposing them. Detection is heuristic; review staged changes before publication. See [Security](SECURITY.md#data-handling).

### Where are settings stored?

Normally under `~/.codexpro`, with profiles in `profiles/` and runtime records in `runtime/`. `CODEXPRO_HOME` overrides the location. Use `codexpro settings` to inspect settings without exposing credentials.

### Is this safe for production?

CodexPro is intended for trusted local development, not OS isolation or shared production authorization. Read [Security](SECURITY.md) before granting Full Bash or using public HTTP.
