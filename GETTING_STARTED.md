# Getting started

## Prerequisites

| Requirement | Check |
| --- | --- |
| **Node.js 22 or newer (required)**; maintained LTS recommended (patched Node.js 24 LTS preferred), plus npm | `node --version`, `npm --version` |
| Git for repository intelligence, checks and Goals | `git --version` |
| Bash for shell-backed operations | On Windows install Git for Windows, or explicitly configure WSL |
| Official OpenAI tunnel-client for default transport | Download the matching OS/architecture asset from [tunnel-client releases](https://github.com/openai/tunnel-client/releases/latest) |
| ChatGPT custom MCP access | Confirm workspace permissions and developer-mode access; see the [OpenAI connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) |

Supported platforms are Windows, Linux and macOS (Intel or Apple Silicon). Use a trusted, existing project directory. Git, Node, Bash and optional tools must be reachable by the terminal/environment launching CodexPro. The server cannot make a missing executable available by itself. Ripgrep is optional; it improves search, but the JavaScript fallback works without it. CodeGraph and LSP are optional integrations rather than installation requirements.

## Install

Install from the [latest stable release](https://github.com/PracticalSwan/codexpro/releases/latest). Node.js 22+ is mandatory; Node.js 20 and earlier are unsupported. The current v0.36.1 package passed cross-platform package and release-integrity checks and live Windows Full Tunnel qualification. Verify its archive and signed provenance before installing. npm's `engines` declaration alone is advisory unless `engine-strict` is enabled (see [npm engines](https://docs.npmjs.com/files/package.json/#engines)); do not bypass the requirement with `--force`. If migrating an older installation, follow the [migration steps](#nodejs-compatibility-migration) first. The command below pins the verified current package.

```bash
npm install -g --engine-strict=true --force=false https://github.com/PracticalSwan/codexpro/releases/download/v0.36.1/codexpro-full-0.36.1.tgz
codexpro --version
```

### Compatibility and release selection

The package passed hosted Windows x64, Ubuntu x64, Intel macOS and Apple Silicon macOS checks on Node 22/24; live ChatGPT Full Tunnel qualification was performed on Windows x64. Other real-world onboarding environments and alternative public transports are best-effort until additional evidence is available.

Stop only the intended owned runtime before replacing an existing installation, and manually start it afterward. GitHub Latest now identifies the qualified stable release. The engine-aware updater discovers strictly newer stable releases from the release list and excludes qualification pre-releases. For newer releases, use the matching tarball and SHA-256 sidecar from [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases). The upstream npm package `codexpro@latest` is not CodexPro Full.

### Verify a downloaded package

For a manual or controlled installation, download the matching archive and `.sha256` sidecar from the release page. Compare the sidecar digest with the archive digest before installing. Replace `VERSION` in the examples with the actual release version. On Windows PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\codexpro-full-VERSION.tgz
Get-Content -LiteralPath .\codexpro-full-VERSION.tgz.sha256
```

On Linux use `sha256sum codexpro-full-VERSION.tgz`; on macOS use `shasum -a 256 codexpro-full-VERSION.tgz`. Do not install if the digests differ. After matching them, run `npm install -g --engine-strict=true --force=false ./codexpro-full-VERSION.tgz`.

For independent provenance verification, if GitHub CLI is available, run the following against the downloaded archive. Replace VERSION and RELEASE_COMMIT with the actual release tag version and exact verified source revision:

    gh attestation verify codexpro-full-VERSION.tgz --repo PracticalSwan/codexpro --signer-workflow PracticalSwan/codexpro/.github/workflows/release.yml --source-ref refs/tags/vVERSION --source-digest RELEASE_COMMIT --deny-self-hosted-runners

The startup updater verifies the checksum, not the signed attestation. The optional manual verification above establishes artifact provenance, not absence of defects.

If the installed command is not found, inspect `npm prefix -g` and the PATH used by the current shell. On Windows, `Get-Command codexpro` helps identify the selected installation; on POSIX, use `command -v codexpro`. The CLI, MCP server and active runtime can be different versions until the current instance is stopped and manually relaunched.

## Hook management (v0.36.1)

v0.36.1 provides a **Hooks** section to Settings, with local-terminal shortcuts for project hook creation, addition, review, enablement and revocation. Commands are not executed by the web page. The existing local `trust hooks` and `hooks staged-commit` commands remain supported. Review executable code and configuration before granting trust; see [trusted project hooks](docs/hooks.md).

## Set up OpenAI Secure MCP Tunnel

The recommended connection requires outbound HTTPS to OpenAI and local access from tunnel-client to CodexPro (by default `127.0.0.1:8787`). It does not require public DNS, inbound port forwarding, or a reverse proxy.

Platform tunnel permissions and ChatGPT developer-mode access are separate. The tunnel must be associated with the intended ChatGPT workspace and the relevant Platform organization. OpenAI documents Tunnels Read + Manage for tunnel administration and Read + Use for running the client or selecting a tunnel. Ask the appropriate administrator for missing access rather than changing unrelated workspace settings. See [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels).

1. Create a Secure MCP Tunnel in OpenAI Platform for the ChatGPT workspace you intend to connect.
2. Install the official `tunnel-client` for your OS and add it to PATH or provide its path during setup.
3. Create a restricted runtime API key with the required tunnel permissions. Save it through the masked prompt:

   ```bash
   codexpro openai-key save
   ```

4. Open a terminal in your project and run:

   ```bash
   codexpro setup
   codexpro doctor
   codexpro settings show
   codexpro start
   ```

   Select OpenAI tunnel mode, enter the non-secret Tunnel ID and save the workspace profile. Keep the runtime running.
5. Enable custom MCP/Developer mode in ChatGPT if required, keep CSP enforcement enabled, and select the tunnel connection using the same ID. UI labels and permissions may vary; see [OpenAI's connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt).

Ask ChatGPT: "Use CodexPro. Call server_config, then open_current_workspace." Keep the returned workspace ID for subsequent calls, especially across MCP sessions.

The local MCP endpoint is loopback-bound and bearer protected. The launcher supplies the local bearer header to tunnel-client for both discovery and normal MCP requests. The Tunnel ID identifies the tunnel; it is not the runtime API key or local HTTP token. Never paste either credential into chat.

### First-call verification

Use read-only calls first, with the desired plugin selected in ChatGPT.

1. `server_config`: confirm root, version/build identity, transport-related settings and Bash/write/tool modes.
2. `open_current_workspace`: confirm the canonical root and retain `workspace_id`.
3. `tool_surface_diagnostics` and `effective_policy`: compare expected and registered tools and inspect workspace restrictions.
4. `git_status` or `tree` (if available): confirm that real project evidence can be read.
5. `codexpro_self_test`: diagnose missing executables or optional integrations when relevant.

If a tool is missing, first check mode and optional flags rather than increasing permissions immediately. An installed package does not guarantee that ChatGPT refreshed its tool schema. Reconnect or refresh the plugin through the current UI after a deliberate profile change and manual launch.

### Read-only onboarding and first authorized edit

Use a small disposable repository first, not a home directory or a repository containing sensitive data. Start with the exact root and \`--write off --bash off\` (the standard profile otherwise permits workspace writes and Safe Bash). Inspect the effective policy and confirm the expected workspace. After a read-only call succeeds, manually stop and relaunch with only the permissions needed for your fixture edit and trusted check. Never disable authentication or broaden roots as a troubleshooting shortcut.

For an image failure, confirm the explicit workspace ID, effective policy, format and file size. The default image limit is at most 2 MB, and an explicit \`max_bytes\` can request up to 6 MB of image bytes (base64 increases the envelope by roughly one third). Wait for the producer to finish writing. A denied path must remain denied. An image metadata response alone does not demonstrate that ChatGPT rendered the image. If an authorized file fails, record sanitized error details and retry through the supported connection, not an alternate access route.

For HTTP failures, inspect \`connection_diagnostics\` and distinguish session errors, authorization, capacity and transport interruption. A missing or expired session requires a fresh supported initialization, not weakening the safety policy. Reconcile operations and file/Git state before repeating mutations.

## Configuration reference

Use the interactive setup or `settings set` for persisted workspace choices; use start flags for deliberate overrides. For ordinary launcher options, explicit CLI flags take precedence over nonempty environment values, then saved profile values, then defaults. Additional allowed-root settings are composed separately. A workspace policy can only tighten the resulting capabilities.

| Launcher flag | Default / meaning |
| --- | --- |
| `--root` | Current working directory; choose the intended project |
| `--project` / `--allow-root` | Additional explicit project roots; avoid broad home access |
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
| `--headless` | Noninteractive launch |
| `--no-profile` | Ignore saved project profile for the launch |

Examples for the next manual launch:

```bash
codexpro settings set --tool-mode standard --bash safe --write workspace
codexpro settings show
```

For inspection-only operation, select `--write off --bash off` and an appropriate tool surface. For a trusted project requiring advanced tools, select `--tool-mode full` and separately enable only required options. Never use Full Bash to bypass workspace policy or an OS-level permission requirement.

The raw server has additional resource settings documented in [Features](FEATURES.md#resource-limits) and `config.example.env`. These are operator configuration, not settings agents should raise automatically.

## Daily operation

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

For hard isolation, create separate profiles, use distinct valid OpenAI tunnel IDs and different ports:

```bash
# In project A
codexpro start --port 8787 --openai-tunnel-id tunnel_A...
# In project B
codexpro start --port 8788 --openai-tunnel-id tunnel_B...
```

Replace the placeholder IDs. Two live launchers cannot share one OpenAI tunnel ID.

## Update or build from source

### Node.js compatibility migration

**Node.js 22+ is required.** Node.js 20 and earlier are unsupported; see the [Node.js release schedule](https://nodejs.org/en/about/previous-releases). GitHub Latest is no longer pinned to v0.35.3. The immutable updater in v0.35.3 and earlier can select a newer release without enforcing its Node engine requirement. It may replace an incompatible installation; the new updater cannot retroactively protect older installed code.

1. Before starting a legacy installation on an unsupported Node version, disable its automatic updates using `codexpro settings user-default --auto-update off` where supported (v0.35.3 supports this command). If the old CLI cannot run, do not launch it; upgrade Node first.
2. Upgrade to a maintained Node.js release (22 minimum, patched 24 LTS recommended). Verify `node --version`, `npm --version`, `npm prefix -g` and the intended CLI path. Stop only the owned runtime if replacement requires it.
3. Download the matching archive and sidecar from [Latest](https://github.com/PracticalSwan/codexpro/releases/latest), verify checksums and provenance as described above, and install manually with `npm install -g --engine-strict=true --force=false ./codexpro-full-VERSION.tgz` (substitute the actual filename). Check `codexpro --version` and `codexpro doctor`; manually start the intended profile. Re-enable automatic updates only if desired.
4. If a legacy automatic update already replaced a package under an unsupported engine, upgrade Node and reinstall the verified archive using the same procedure. Preserve saved profiles and trust state.

The engine-aware updater checks a bounded stable release list, performs an engine-strict dry-run and enforces engines during installation. An incompatible target is rejected before package replacement.

Global npm installations using the engine-aware updater check for strictly newer stable GitHub releases at manual startup and verify the archive checksum. Updates defer if runtime ownership is active or uncertain. After a successful update, run `codexpro start` again. Disable with `codexpro settings user-default --auto-update off`, restore with `on`, or use `codexpro start --auto-update off` for one launch. A failed replacement may retain a lock requiring operator review.

For unreleased source changes:

```bash
git clone https://github.com/PracticalSwan/codexpro.git
cd codexpro
npm ci
npm run build
npm pack
# Install the tarball filename printed by npm pack.
```

Run `npm install -g --engine-strict=true --force=false ./codexpro-full-<version>.tgz` with the actual filename, then `codexpro --version`. Stop any user-owned runtime before replacing its installation. Profiles are stored separately under `~/.codexpro` by default.

### Uninstall or reinstall

Confirm the global Node environment using npm prefix -g and inspect all saved profiles and active CodexPro instances. Stop only the intended owned runtime with codexpro stop --root <project>, then verify its status. Run npm uninstall -g codexpro-full in the verified Node environment. Check package absence and executable resolution; do not remove an unrelated upstream package or its CLI. Saved profiles, preferences, trust and credentials remain separate under the configured CodexPro home. Preserve them by default; revoke unused keys through the provider and review any user-state deletion separately. To reinstall, use the verified release archive and start manually after checking configuration.

## Troubleshooting startup

| Symptom | Check |
| --- | --- |
| Command missing or wrong version | PATH, selected global installation, `codexpro --version` and live build identity |
| Tunnel ID not listed | Target ChatGPT workspace association, Platform organization and Tunnels Use permission |
| Client cannot become ready | Correct tunnel-client binary, saved runtime credential, outbound HTTPS, local server health |
| Port already in use | `codexpro status`; identify actual listener ownership before any stop or alternate port |
| Tools missing after configuration | Saved vs active profile, tool surface diagnostics, workspace policy, client discovery cache |
| Bash executable unavailable | `codexpro doctor` / `codexpro_self_test`; choose the intended native or WSL executable |
| No Ripgrep | Use the bounded JavaScript search fallback; check executable PATH for the actual launcher environment |

For alternate transports see [Domain setup](DOMAIN_SETUP.md). For access modes see [Features](FEATURES.md); for operational problems see [FAQ](FAQ.md) and [Security](SECURITY.md).
