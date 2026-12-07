# Getting started

## Install

Requires Node.js 20+, Git, Windows/Linux/macOS (Intel or Apple Silicon), and access to custom MCP connections in ChatGPT.

Install the stable GitHub Release package:

```bash
npm install -g https://github.com/PracticalSwan/codexpro/releases/download/v0.35.1/codexpro-full-0.35.1.tgz
codexpro --version
```

For newer releases, use the matching tarball and SHA-256 sidecar from [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases/latest). The upstream npm package `codexpro@latest` is not CodexPro Full.

## Set up OpenAI Secure MCP Tunnel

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

The local MCP endpoint is loopback-bound and bearer protected. Never paste the runtime key or bearer token into chat.

## Daily operation

| Command | Purpose |
| --- | --- |
| `codexpro start` | Start manually from the saved project |
| `codexpro status` | Inspect that workspace's runtime |
| `codexpro doctor` | Diagnose prerequisites and connection |
| `codexpro settings` | Review or edit saved next-launch settings |
| `codexpro stop` | Stop the verified workspace-owned runtime |

Use `codexpro --help` for flags. The local control page also edits next-launch settings. Stop an existing instance before starting a replacement; CodexPro does not automatically restart user-owned runtimes.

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

For alternate transports see [Domain setup](DOMAIN_SETUP.md). For access modes see [Features](FEATURES.md); for operational problems see [FAQ](FAQ.md) and [Security](SECURITY.md).
