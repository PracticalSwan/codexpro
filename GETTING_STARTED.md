# Getting started

Install CodexPro Full, connect ChatGPT to a local project and verify the connection. For advanced configuration, see [Features](FEATURES.md).

[Prerequisites](#prerequisites) · [Install](#1-install) · [Connect](#2-set-up-openai-secure-mcp-tunnel) · [First use](#3-open-your-project) · [Daily use](#daily-operation) · [Updates](#updates-and-uninstallation)

## Prerequisites

| Requirement | Details |
| --- | --- |
| Node.js and npm | **Node.js 22+ required**; maintained LTS recommended (Node.js 24 LTS preferred) |
| Git | Required for repository workflows; [Git for Windows](https://git-scm.com/download/win) also supplies native Bash |
| Bash | Required for shell-backed operations; on Windows, WSL is an explicit alternative |
| ChatGPT | Custom MCP access and permission to connect apps |
| OpenAI Platform | Permission to create/use a Secure MCP Tunnel and a restricted runtime API key |

Check your terminal with:

```bash
node --version
npm --version
git --version
```

Windows, Linux and macOS (Intel and Apple Silicon) have passed hosted package checks. Live ChatGPT Full Tunnel has been verified on Windows; other host configurations and alternative transports have more limited live validation. Ripgrep, CodeGraph and LSP are optional.

<a name="install"></a>

## 1. Install

Download the archive and matching checksum from the [latest stable GitHub release](https://github.com/PracticalSwan/codexpro/releases/latest). Follow [package verification](SECURITY.md#verify-release-packages) before installing. In your download directory, use the actual archive filename:

```bash
npm install -g --engine-strict=true --force=false ./codexpro-full-VERSION.tgz
codexpro --version
```

Replace `VERSION` with the downloaded version. Use the engine-strict flags so an incompatible Node version is rejected. This is the `codexpro-full` package, not the upstream npm package `codexpro`.

Upgrading an existing installation? Read [Node.js migration](#nodejs-compatibility-migration) first, and stop the intended running instance before replacing its package.

<a name="set-up-openai-secure-mcp-tunnel"></a>

## 2. Set up OpenAI Secure MCP Tunnel

The recommended transport uses outbound HTTPS and a loopback listener; no public URL or inbound port forwarding is required.

### Prepare the tunnel

1. Create a Secure MCP Tunnel for the intended ChatGPT workspace in [OpenAI Platform](https://platform.openai.com/). See [OpenAI's tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) for organization, workspace and permission requirements.
2. Download the official [tunnel-client](https://github.com/openai/tunnel-client/releases/latest) for your operating system and architecture. Add it to PATH or provide its path during setup.
3. Create a restricted runtime key with the required tunnel permissions. Save it using the masked local prompt:

   ```bash
   codexpro openai-key save
   ```

The Tunnel ID is an identifier, not the API key. Do not put the API key or local HTTP bearer token in chat.

### Configure and start CodexPro

Open a terminal in your project directory:

```bash
codexpro setup
codexpro doctor
codexpro settings show
codexpro start --write off --bash off
```

In setup, choose OpenAI tunnel mode, enter the Tunnel ID and save the project profile. The launch above disables writes and Bash for your first connection. Keep CodexPro running.

### Connect in ChatGPT

Enable custom MCP/Developer mode where required, keep CSP enforcement enabled, and select the tunnel connection using the same Tunnel ID. See [OpenAI's connection guide](https://developers.openai.com/plugins/deploy/connect-chatgpt) for the current interface.

## 3. Open your project

Ask ChatGPT:

> Use CodexPro. Call `server_config`, then `open_current_workspace`. Confirm the workspace and inspect its files without changing anything.

Confirm the root and permissions are correct. Keep the returned workspace ID for subsequent calls. For a fuller diagnostic, see [connection verification](docs/usage-workflows.md#connection-verification).

When ready to allow changes in a trusted project, stop the read-only instance and manually start with the desired permissions:

```bash
codexpro stop
codexpro start --tool-mode standard --write workspace --bash safe
```

These flags apply to this launch. Use `codexpro settings` to save your preferences. Choose the least access needed; read [Security](SECURITY.md) before granting broader permissions.

## Daily operation

| Command | Purpose |
| --- | --- |
| `codexpro start` | Start the saved project manually |
| `codexpro status` | Check the running instance |
| `codexpro doctor` | Diagnose prerequisites and connection |
| `codexpro settings` | Review or change next-launch settings |
| `codexpro stop` | Stop the intended workspace's instance |

### Runtime and profile lifecycle

Saved settings apply at the next manual launch. They do not change a running instance. Check `codexpro status` and stop only the instance you intend to replace. See [runtime management](docs/usage-workflows.md#runtime-management) for details.

### Multiple projects

A runtime can allow several specific project roots. Separate simultaneous runtimes require different ports and tunnel identities. See [multi-project setup](docs/usage-workflows.md#multiple-projects).

<a name="update-or-build-from-source"></a>

## Updates and uninstallation

The automatic updater checks newer stable releases at manual startup, verifies the archive checksum and enforces engine requirements. It defers when runtime ownership is active or uncertain. After a successful update, manually run `codexpro start` again.

To turn automatic updates off or back on for your user account:

```bash
codexpro settings user-default --auto-update off
codexpro settings user-default --auto-update on
```

For a one-time launch, use `codexpro start --auto-update off`. For a manual update, stop the intended running instance and repeat the verified installation procedure. If replacing the package fails and leaves an update lock, review the failure before retrying. To build an unreleased version, see [Contributing](CONTRIBUTING.md#build-from-source).

### Node.js compatibility migration

Node.js 20 and earlier are unsupported. Older installations (v0.35.3 and earlier) can attempt an incompatible automatic update without enforcing the new engine requirement.

1. Do not start an old installation on an unsupported Node version. Where supported, disable its updater with `codexpro settings user-default --auto-update off`.
2. Upgrade Node to a maintained version (22 minimum). Check `node --version`, `npm --version` and `npm prefix -g`.
3. Stop the intended instance, then download, verify and manually install the current release using the engine-strict command above.
4. Confirm `codexpro --version` and `codexpro doctor`, then manually start your saved profile. If an old updater already installed an incompatible package, use the same recovery steps. Preserve saved profiles and trust state.

### Uninstall or reinstall

Check `npm prefix -g` and `codexpro profiles list` to confirm the intended installation and its running instances. Stop only instances you intend to remove, verify their status, and run:

```bash
npm uninstall -g codexpro-full
```

Saved profiles, trust, preferences and credentials remain separate under the CodexPro home (normally `~/.codexpro`). Preserve them by default. Revoke unused keys through their issuing service; do not delete unrelated packages or user state. Reinstall from a verified release archive when needed.

## Troubleshooting

| Problem | First check |
| --- | --- |
| Command not found | `npm prefix -g` and PATH; use `Get-Command codexpro` on Windows or `command -v codexpro` on Linux/macOS |
| Tunnel unavailable | `codexpro doctor`; workspace association, client executable and permissions |
| Port already in use | `codexpro status`; verify ownership before stopping anything |
| Missing tools | Active configuration, effective policy and ChatGPT tool discovery |

For more help, see [FAQ](FAQ.md).

## Next steps

[Features and configuration](FEATURES.md) · [Workflows](docs/usage-workflows.md) · [Alternative transports](DOMAIN_SETUP.md) · [Security](SECURITY.md)
