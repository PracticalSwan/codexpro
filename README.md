<p align="center"><img src="docs/favicon.svg" width="72" height="72" alt="CodexPro Full logo"></p>

# CodexPro Full

Connect ChatGPT to your local development projects through MCP.

[![CI](https://img.shields.io/github/actions/workflow/status/PracticalSwan/codexpro/ci.yml?branch=main)](https://github.com/PracticalSwan/codexpro/actions) [![Release](https://img.shields.io/github/v/release/PracticalSwan/codexpro)](https://github.com/PracticalSwan/codexpro/releases)

[中文](README_ZH.md) · [Website](https://practicalswan.github.io/codexpro/) · [MIT License](LICENSE)

CodexPro runs on your computer and connects a compatible ChatGPT session to explicitly allowed repositories through OpenAI Secure MCP Tunnel or an optional HTTP transport.

- Inspect code, project instructions, Git changes and artifacts.
- Edit files within configured permissions, run tests and review changes.
- Recover interrupted work using operation receipts, checkpoints and task snapshots.
- Use optional code intelligence, durable verification jobs, Goals and Testing Labs.

## Quick start

Requires Node.js 22+ (latest patched Node.js 24 LTS recommended), Git for repository workflows, Windows/Linux/macOS (Intel or Apple Silicon), and a ChatGPT account with appropriate custom MCP access.

1. Install `codexpro-full` from [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases) and complete the one-time tunnel setup in [Getting started](GETTING_STARTED.md).
2. Run these commands in your project:

   ```bash
   codexpro setup
   codexpro doctor
   codexpro start
   ```

3. Connect ChatGPT with the same Tunnel ID and ask it to open the allowed workspace.

Choose Minimal, Standard or Full tools; configure write and shell permissions separately. Start with specific project roots and Safe Bash. Full Bash is not an OS sandbox.

## Documentation

[Setup](GETTING_STARTED.md) · [Features](FEATURES.md) · [Workflows](docs/usage-workflows.md) · [Testing Labs](docs/testing-labs.md) · [FAQ](FAQ.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

An independent MIT-licensed fork of [rebel0789/codexpro](https://github.com/rebel0789/codexpro), distributed as `codexpro-full` with the `codexpro` CLI.
