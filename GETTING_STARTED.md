# Getting started

## Prerequisites

| Requirement | Check |
| --- | --- |
| Node.js 20+ and npm | `node --version`, `npm --version` |
| Git for repository intelligence, checks and Goals | `git --version` |
| Bash for shell-backed operations | On Windows install Git for Windows, or explicitly configure WSL |
| Official OpenAI tunnel-client for default transport | Download the matching OS/architecture asset from [tunnel-client releases](https://github.com/openai/tunnel-client/releases/latest) |
| ChatGPT custom MCP access | Confirm workspace permissions and developer-mode access; see the [OpenAI connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) |

Supported platforms are Windows, Linux and macOS (Intel or Apple Silicon). Use a trusted, existing project directory. Git, Node, Bash and optional tools must be reachable by the terminal/environment launching CodexPro. The server cannot make a missing executable available by itself. Ripgrep is optional; it improves search, but the JavaScript fallback works without it. CodeGraph and LSP are optional integrations rather than installation requirements.

## Install

Install the stable GitHub Release package:

```bash
npm install -g https://github.com/PracticalSwan/codexpro/releases/download/v0.35.2/codexpro-full-0.35.2.tgz
codexpro --version
```

For newer releases, use the matching tarball and SHA-256 sidecar from [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases/latest). The upstream npm package `codexpro@latest` is not CodexPro Full.

### Verify a downloaded package

For a manual or controlled installation, download the matching archive and `.sha256` sidecar from the release page. Compare the sidecar digest with the archive digest before installing. Replace `VERSION` in the examples with the actual release version. On Windows PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath .\codexpro-full-VERSION.tgz
Get-Content -LiteralPath .\codexpro-full-VERSION.tgz.sha256
```

On Linux use `sha256sum codexpro-full-VERSION.tgz`; on macOS use `shasum -a 256 codexpro-full-VERSION.tgz`. Do not install if the digests differ. After matching them, run `npm install -g ./codexpro-full-VERSION.tgz`.

If the installed command is not found, inspect `npm prefix -g` and the PATH used by the current shell. On Windows, `Get-Command codexpro` helps identify the selected installation; on POSIX, use `command -v codexpro`. The CLI, MCP server and active runtime can be different versions until the current instance is stopped and manually relaunched.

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

Global npm installations check for strictly newer stable GitHub releases at manual startup and verify the archive checksum. Updates defer if runtime ownership is active or uncertain. After a successful update, run `codexpro start` again. Disable with `codexpro settings user-default --auto-update off`, restore with `on`, or use `codexpro start --auto-update off` for one launch. A failed replacement may retain a lock requiring operator review.

For unreleased source changes:

```bash
git clone https://github.com/PracticalSwan/codexpro.git
cd codexpro
npm ci
npm run build
npm pack
# Install the tarball filename printed by npm pack.
```

Run `npm install -g ./codexpro-full-<version>.tgz` with the actual filename, then `codexpro --version`. Stop any user-owned runtime before replacing its installation. Profiles are stored separately under `~/.codexpro` by default.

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
