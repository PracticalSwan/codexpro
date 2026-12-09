<p align="center"><img src="docs/favicon.svg" width="72" height="72" alt="CodexPro Full 标志"></p>

# CodexPro Full

通过 MCP 将 ChatGPT 连接到本地开发项目。

[![CI](https://img.shields.io/github/actions/workflow/status/PracticalSwan/codexpro/ci.yml?branch=main)](https://github.com/PracticalSwan/codexpro/actions) [![Release](https://img.shields.io/github/v/release/PracticalSwan/codexpro)](https://github.com/PracticalSwan/codexpro/releases)

[English](README.md) · [网站](https://practicalswan.github.io/codexpro/zh.html) · [MIT 许可](LICENSE)

CodexPro 在你的电脑上运行，通过 OpenAI Secure MCP Tunnel 或可选的 HTTP 传输，将兼容的 ChatGPT 会话连接到明确授权的代码仓库。

- 检查代码、项目指令、Git 变更和文件。
- 在配置权限范围内编辑文件、运行测试并审查变更。
- 通过操作回执、检查点及任务快照恢复中断的工作。
- 按需使用代码智能、持久化验证任务、Goals 和 Testing Labs。
- 配置工作区权限、有限的防误操作检查及需明确授予信任的本地钩子。

## 快速开始

**必须使用 Node.js 22 或更高版本**（推荐仍受维护且已安装最新安全补丁的 Node.js 24 LTS）。不再支持 Node.js 20 及更早版本。还需要 npm、Git（代码仓库工作流）、Windows/Linux/macOS（Intel 或 Apple Silicon），以及具备相应自定义 MCP 权限的 ChatGPT 账号。

1. 按照[安装指南](GETTING_STARTED.md)，从 [GitHub 最新稳定版](https://github.com/PracticalSwan/codexpro/releases/latest) 使用 engine-strict 安装命令安装 `codexpro-full`。旧版用户应先按指南完成 Node.js 迁移，再进行一次性隧道配置。
2. 在项目目录运行：

   ```bash
   codexpro setup
   codexpro doctor
   codexpro start
   ```

3. 在 ChatGPT 中使用相同的 Tunnel ID 建立连接，请其打开已授权的工作区。

选择 Minimal、Standard 或 Full 工具模式，并分别设置写入与 Shell 权限。优先使用指定项目目录和 Safe Bash。Full Bash 不是操作系统沙箱。

## 文档

[安装](GETTING_STARTED.md) · [功能](FEATURES.md) · [工作流](docs/usage-workflows.md) · [Testing Labs](docs/testing-labs.md) · [常见问题](FAQ_ZH.md) · [安全](SECURITY.md) · [贡献](CONTRIBUTING.md)

本项目是 [rebel0789/codexpro](https://github.com/rebel0789/codexpro) 的独立维护分支，使用 MIT 许可，分发包名为 `codexpro-full`，命令为 `codexpro`。
