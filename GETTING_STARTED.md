# CodexPro Full — Getting Started

This guide covers installation, first-time OpenAI Secure MCP Tunnel setup, daily startup, and safe multi-project/multi-session use.

## 1. Choose what to install

CodexPro Full is the `PracticalSwan/codexpro` fork. The installed command is still `codexpro`.

### Stable tagged release

Use the GitHub Release artifact when you want the latest tagged/stable build:

```bash
npm install -g https://github.com/PracticalSwan/codexpro/releases/download/v0.35.1/codexpro-full-0.35.1.tgz
codexpro --version
```

### Latest `main`

The **0.35.1** release includes v13 card fixes, Testing Labs, global instruction discovery, startup auto-update, Full Access accident guards, Auto Bash transcripts and macOS support. Build main only for later unreleased work; independent timeouts and manual startup remain.

```bash
git clone https://github.com/PracticalSwan/codexpro.git
cd codexpro
git checkout main
git pull --ff-only origin main
npm install
npm run build
npm pack
npm install -g ./codexpro-full-0.35.1.tgz
codexpro --version
```

Version 0.35.1 preserves the earlier usability, dependency, tunnel and process fixes. The operator must start CodexPro manually after installation.

When an existing runtime uses the configured port, `codexpro doctor` reports the identity-verified running instance from that workspace as a warning rather than an unrelated conflict. Do not launch a second instance; use `codexpro status --root <workspace>` to check the current runtime.

Do **not** install `codexpro@latest` from npm expecting CodexPro Full; that is the upstream distribution, not this fork.

### Bash transcript controls

Bash uses `auto` by default: compact success and detailed failure. In ChatGPT, the Bash tool accepts `transcript: "auto"`, `"compact"` or `"full"` for a single command. Use the existing structured stdout/stderr rather than rerunning for display. In 0.35.1, v13 uses ordinary MCP results for Bash even with rich cards enabled. The connected client controls activity visibility; request the relevant transcript explicitly if its interface collapses earlier results. The local settings page and `codexpro settings set --bash-transcript auto` configure the default for future starts. Output remains bounded and redacted.

### Full Access accident prevention (0.35.0)

Full mode keeps normal trusted development commands available. Selected direct destructive shell/Git commands are blocked; use guarded exact-file edits and `scratch_artifact` for task-owned temporary files. The latter requires Full host Bash and workspace-write mode. The server provides capability-aware tool-routing guidance, but model usage is not guaranteed. See [Security](SECURITY.md) and [Advanced workflows](docs/usage-workflows.md).

### Instruction discovery (0.35.0)

Opening a workspace returns the selected global `AGENTS.override.md` or `AGENTS.md` from `CODEX_HOME` (default `~/.codex`), then the selected workspace-root instructions. Resolve nested guidance with `instructions_for_path` before editing. More specific project conventions refine general defaults without weakening security or authorization. Only the recognized instruction files are read outside the workspace; no generic home access is granted. Guidance is redacted and bounded, and incomplete chains are explicitly reported. Do not put secrets in instruction files.

### Startup auto-update (0.35.0)

Globally npm-installed CodexPro checks for strictly newer stable GitHub releases at manual startup. It verifies SHA-256 before replacing the package, defers while any CodexPro runtime is active or cannot be safely excluded, and never restarts a service. Use `codexpro settings user-default --auto-update off` to disable updates, `on` to enable them, or `codexpro start --auto-update off` to skip a launch. Run `codexpro start` again after an installed update. Source checkouts and isolated installs are not updated. An interrupted or failed replacement may require operator inspection and recovery of its installation lock.

### Optional per-user Local Service Probe preference (0.33.2+)

The probe remains **off by default** in the distributed package and for every user who has not opted in. To enable it for only your own operating-system account and all workspace profiles you create later, run `codexpro settings user-default --local-service-probe on`. This saves a preference under your account's CodexPro home; it does not change the machine-wide or packaged defaults or retroactively rewrite other users' profiles. Use `codexpro settings set --local-service-probe on --tool-mode full` in each existing profile you want to enable. An individual workspace can override the user preference with `codexpro settings set --local-service-probe off`; an explicit launch flag also overrides it. To restore your account's default-off behavior for new profiles, run `codexpro settings user-default --local-service-probe off`. Changes affect the next launch; the probe is Full-mode only and restricted to explicit loopback GET/HEAD without credentials or redirects.

## 2. Prerequisites

Install or prepare:

- Node.js 20 or newer
- Git
- a ChatGPT surface that supports custom MCP/plugin connections
- the official OpenAI `tunnel-client` for the recommended connection path
- an OpenAI Platform Secure MCP Tunnel (`tunnel_...`)
- a restricted OpenAI runtime API key authorized for the tunnel

Keep ChatGPT Developer mode enabled. In the current ChatGPT UI, individual users typically find it under **Settings → Apps → Advanced settings**; Business/Enterprise/Edu workspaces may require administrator enablement first. Keep CSP enforcement enabled when that control is shown.

Official ChatGPT MCP connection documentation:

- <https://developers.openai.com/apps-sdk/deploy/connect-chatgpt>

## 3. One-time OpenAI tunnel setup

1. In OpenAI Platform, create a Secure MCP Tunnel for the ChatGPT workspace that will use CodexPro.
2. Install the official `tunnel-client` for your operating system and make it available on `PATH`, or provide its path during CodexPro setup.
3. Create a restricted runtime API key with the tunnel permissions required by the Platform setup.
4. Store that key locally with CodexPro's masked prompt:

```bash
codexpro openai-key save
```

Do not paste the runtime API key into ChatGPT, source files, Git, or workspace profiles.

## 4. Configure a project

Run setup from the repository ChatGPT should use:

```bash
cd /path/to/your/project
codexpro setup
```

For the recommended path, select the OpenAI tunnel mode and provide the non-secret `tunnel_...` ID. Save the workspace profile when prompted.

Check the result before starting the connector:

```bash
codexpro doctor
codexpro settings show
```

Daily startup from that project is then:

```bash
codexpro start
```

CodexPro keeps the local MCP server loopback-bound and bearer protected while the official tunnel client forwards the connection.

## 5. Connect ChatGPT

In ChatGPT, open the custom app/MCP connection UI (labels can vary by plan/client), choose the tunnel connection, and select or paste the same `tunnel_...` ID.

Then start a chat with a bounded discovery prompt such as:

```text
Use CodexPro. Call server_config, then open_current_workspace with include_tree=false.
```

When `open_workspace` returns a `workspace_id`, keep using that ID explicitly after MCP/session turnover.

## 6. Recommended: multiple ChatGPT sessions, multiple projects

For most users, run **one CodexPro runtime** and allow every project you want that runtime to serve. Version 0.35.0 includes simplified local setup and the current multi-session/isolation fixes and maintenance hardening, including ownership-safe tunnel scratch cleanup. If later changes are listed under **Unreleased** in `CHANGELOG.md`, use current `main` only when you specifically need those newer changes.

Example:

```text
Project A: C:\code\app
Project B: D:\work\api
```

One-time launch without saving Project B:

```powershell
cd "C:\code\app"
codexpro start --project "D:\work\api"
```

Or save Project B permanently in Project A's launch profile:

```powershell
cd "C:\code\app"
codexpro settings set --project "D:\work\api"
codexpro settings show
codexpro start
```

Open two ChatGPT conversations. In the first, select Project A with `open_workspace`; in the second, select Project B. Each conversation should retain and pass its own returned `workspace_id`.

A good per-chat pattern is:

```text
Chat 1: call server_config, then open_workspace for C:\code\app
Chat 2: call server_config, then open_workspace for D:\work\api
```

This gives separate workspace selection per MCP session while sharing one healthy runtime/tunnel.

Remove saved extra projects with:

```bash
codexpro settings set --clear-projects
```

## 7. Hard isolation: two independent CodexPro runtimes

Use two processes only when you need connector/process isolation. Each simultaneous runtime must have:

- a different local port, and
- a different OpenAI tunnel ID (or a distinct HTTP fallback endpoint).

Example:

```powershell
# Terminal 1
cd "C:\code\app"
codexpro start --port 8787 --openai-tunnel-id tunnel_A...

# Terminal 2
cd "D:\work\api"
codexpro start --port 8788 --openai-tunnel-id tunnel_B...
```

CodexPro intentionally rejects a second live launcher that reuses an already active OpenAI tunnel ID. A different local port alone does not create a separate ChatGPT connector identity.

If you see an error that the tunnel is already active, choose one of these fixes:

1. use the existing runtime and add the second project with `--project` / `settings set --project`, or
2. create and configure a different OpenAI tunnel ID for the second runtime.

## Testing Labs

Version 0.35.0 includes `codexpro labs` for counterfactual tests and offline contract fixtures. For setup, permissions and examples, see [Testing Labs](docs/testing-labs.md).

## 8. Common problems

### `Workspace root is outside allowed roots`

Add that project to the launch profile and start a new runtime:

```bash
codexpro settings set --project /path/to/other/project
codexpro start
```

Saved profile changes apply to the next launch.

### `Unknown workspace_id`

Call `open_workspace` again for the intended allowed project, then use the newly returned `workspace_id` explicitly.

### Tunnel/session instability

Run:

```bash
codexpro doctor
codexpro settings show
```

Confirm only one live CodexPro launcher owns a given OpenAI tunnel ID. In 0.32.4 and later, duplicate tunnel ownership is rejected before takeover. The launcher also heartbeats the active tunnel after startup and automatically replaces only the tunnel-client child if it exits or remains not-ready; the local MCP runtime stays in place.

## 9. Safe defaults to keep

- Keep ChatGPT Developer-mode CSP enforcement enabled.
- Keep CodexPro authentication enabled.
- Allow only repositories you actually want ChatGPT to access.
- Keep Git push disabled unless you explicitly need it.
- In 0.33.0 and later, keep local handoff remote mutation blocked unless the exact workflow explicitly authorizes `--allow-remote-mutations`; reconcile interrupted/orphaned receipts before retrying material side effects.
- Never reuse one OpenAI tunnel ID across two simultaneous CodexPro runtimes.
- Never paste runtime API keys, MCP bearer tokens, private keys, or `.env` contents into chat.

## 10. Updating later

For a stable tagged release, install the newer GitHub Release artifact when one is published.

For a source installation:

```bash
cd /path/to/codexpro
git pull --ff-only origin main
npm install
npm run build
npm pack
npm install -g ./codexpro-full-0.35.1.tgz
codexpro --version
codexpro doctor
```

Saved workspace profiles under `~/.codexpro` remain separate from the package installation.

For local operator evidence, use `codexpro --version --verbose`, `codexpro status --json`, and `codexpro profiles show --current --json`. These commands are read-only; the guarded `codexpro stop` command is the only new lifecycle action and requires exact recorded process/start-identity ownership. Standard/Full MCP sessions also expose bounded notebook/table/dependency readers and enriched workspace/verification evidence. The optional local-service probe remains disabled unless you explicitly enable `CODEXPRO_LOCAL_SERVICE_PROBE=1` for a Full-mode launch.

For feature details and security boundaries, continue with [README.md](README.md), [FEATURES.md](FEATURES.md), [FAQ.md](FAQ.md), and [SECURITY.md](SECURITY.md).
