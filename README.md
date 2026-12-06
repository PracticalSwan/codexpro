<p align="center"><img src="docs/favicon.svg" width="72" height="72" alt="CodexPro Full logo"></p>
<h1 align="center">CodexPro Full</h1>
<p align="center">Give ChatGPT a real local development workspace through MCP.</p>

<p align="center">
  <a href="https://github.com/PracticalSwan/codexpro/actions"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/PracticalSwan/codexpro/ci.yml?branch=main"></a>
  <a href="https://github.com/PracticalSwan/codexpro/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/PracticalSwan/codexpro"></a>
  <a href="LICENSE">MIT License</a> · <a href="README_ZH.md">中文</a> · <a href="https://practicalswan.github.io/codexpro/">Website</a>
</p>

## What is CodexPro Full?

CodexPro Full connects a compatible ChatGPT MCP client to repositories and directories on your own computer. Instead of uploading files repeatedly or copying terminal output into a conversation, let ChatGPT inspect the current project, make authorized changes, run verification, and recover development context through one workspace-scoped bridge.

The local server runs on your machine. OpenAI Secure MCP Tunnel connects it to ChatGPT without exposing a public development server; other supported tunnel transports are explicit alternatives. You choose the allowed workspace roots and the permissions available to the assistant.

**Typical workflows**

| You want to | CodexPro helps ChatGPT |
|---|---|
| Understand an unfamiliar repository | Read instructions, search files, inspect symbols, Git history and related tests |
| Fix or implement a feature | Make guarded edits and patches, inspect diffs, create checkpoints, and run project checks |
| Debug a long-running task | Read process output, track verification jobs, and inspect bounded recovery evidence |
| Continue work across sessions | Recover workspace state, task snapshots, handoffs and opt-in local Codex transcripts |
| Work with research or visual projects | Inspect notebooks, tabular data, screenshots, documents and artifacts |

CodexPro is not a new AI model, a model API proxy, a quota bypass, an autonomous agent platform, or a general-purpose remote desktop. ChatGPT and Codex remain separate product surfaces with their own access and limits.

## Quick start

**Requirements:** Node.js 20+, Git for repository workflows, Windows, Linux or macOS (Apple Silicon or Intel), and access to custom MCP apps in your ChatGPT plan/workspace.

1. Install the current public stable release:

   ```powershell
   npm install -g https://github.com/PracticalSwan/codexpro/releases/download/v0.35.1/codexpro-full-0.35.1.tgz
   ```

2. Open a terminal in the project you want to connect:

   ```powershell
   codexpro setup
   codexpro doctor
   codexpro start
   ```

3. In ChatGPT's custom MCP app settings, choose **Tunnel** and select or enter the OpenAI Tunnel ID from your setup. Follow the [connection guide](GETTING_STARTED.md) for account/workspace prerequisites, multi-project access and alternate transports.

After initial setup, use `codexpro start` from the same project to reuse its profile. Version 0.35.0 returns global Codex-home AGENTS guidance first, then project guidance when opening a workspace; resolve nested guidance with `instructions_for_path` before edits. CodexPro starts only when you request it. Version 0.35.0 also checks for newer stable releases at manual startup, enabled by default; use `codexpro settings user-default --auto-update off` to disable it. If an update is installed, run `codexpro start` again.

### Choose the right access level

- **Minimal / Standard:** start with a smaller tool surface for common repository tasks.
- **Full:** enable advanced evidence, research and engineering tools where your selected mode and workspace policy allow.
- **Safe Bash:** common project verification commands. Use Full Bash only for trusted local projects.
- **Write access:** explicitly choose workspace edits, handoff-only output, or read-only access.

You can allow more than one project through the same tunnel. Keep the allowed roots specific rather than granting access to your entire home directory.

Bash uses automatic transcripts: concise on success, detailed on failure. ChatGPT can request `transcript: "full"` (or `"compact"`/`"auto"`) per command without a restart. Since 0.35.1, terminal calls use ordinary MCP results while selected summaries keep rich v13 cards; the host controls activity visibility.

## Full Access guardrails (0.35.0)

Full Bash keeps trusted development commands available while blocking selected direct destructive shell/Git operations. Use `scratch_artifact` for disposable task files and ownership-validated cleanup. The MCP server recommends relevant tools by capability and task; this is not a sandbox or a guarantee of model tool selection. See [Security](SECURITY.md) and [Advanced workflows](docs/usage-workflows.md).

## Testing Labs (0.35.0)

Two engineering workflows are included in 0.35.0:

- **Counterfactual Test Lab** — deliberately change selected source behavior in disposable copies and see whether existing tests detect the change. A passing baseline is required; invalid and inconclusive cases remain separate.
- **Offline Contract Lab** — generate repeatable JSON fixtures and HTTP failure scenarios from supported JSON Schema and OpenAPI 3.1 JSON contracts, without calling a real provider.

Run `codexpro labs` to see the commands, or ask ChatGPT to use `challenge_tests` or `simulate_contract` in Full mode. See the [Testing Labs guide](docs/testing-labs.md) for examples, access requirements and limits.

## Everyday commands

| Command | Purpose |
|---|---|
| `codexpro setup` | Guided workspace and tunnel configuration |
| `codexpro start` | Start the saved local server and tunnel |
| `codexpro status` | Check the current workspace runtime and build |
| `codexpro doctor` | Diagnose prerequisites and connection issues |
| `codexpro settings` | Review or change saved preferences |
| `codexpro stop` | Stop the verified workspace-owned runtime |

## Safety and privacy

Workspace restrictions, authentication, redaction, project rules, guarded writes and process ownership are enforced locally. Your profiles and runtime credentials stay outside source repositories. Full Bash and trusted test execution are not an OS sandbox; only connect projects you trust and grant the minimum access required. See [Security](SECURITY.md).

## Documentation

[Getting started](GETTING_STARTED.md) · [Feature map](FEATURES.md) · [Advanced workflows](docs/usage-workflows.md) · [Testing Labs](docs/testing-labs.md) · [FAQ](FAQ.md) · [Workspace policy](docs/workspace-policy.md) · [Contributing](CONTRIBUTING.md)

The canonical releases are on [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases). CodexPro Full is an independently maintained MIT-licensed fork of [rebel0789/codexpro](https://github.com/rebel0789/codexpro), distributed as `codexpro-full` with the `codexpro` CLI.
