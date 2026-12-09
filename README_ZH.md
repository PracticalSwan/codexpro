<p align="center"><img src="docs/favicon.svg" width="72" height="72" alt="CodexPro Full 标志"></p>

# CodexPro Full

通过 MCP 将 ChatGPT 连接到本地开发项目。

[![CI](https://img.shields.io/github/actions/workflow/status/PracticalSwan/codexpro/ci.yml?branch=main)](https://github.com/PracticalSwan/codexpro/actions) [![Release](https://img.shields.io/github/v/release/PracticalSwan/codexpro)](https://github.com/PracticalSwan/codexpro/releases)

[English](README.md) · [网站](https://practicalswan.github.io/codexpro/zh.html) · [MIT 许可](LICENSE)

CodexPro Full 在你的电脑上运行，让兼容的 ChatGPT 会话访问明确授权的项目。默认通过 OpenAI Secure MCP Tunnel 传输请求，文件操作和命令在本地执行。

## 主要功能

- **理解项目：** 阅读源码、项目指令、Git 历史及项目文件。
- **开发与验证：** 在权限范围内编辑文件、运行测试并审查变更。
- **继续工作：** 恢复中断的操作，跟踪耗时较长的验证任务。
- **扩展工作流：** 按需使用 CodeGraph、Testing Labs、Goals 和本地钩子。

## 快速开始

**必须使用 Node.js 22 或更高版本**，并安装 npm、Git（代码仓库工作流），同时具备 ChatGPT 自定义 MCP 权限。支持 Windows、Linux 和 macOS；实际验证范围见安装指南。

1. 按照[安装指南（英文）](GETTING_STARTED.md)安装 [最新发行版](https://github.com/PracticalSwan/codexpro/releases/latest)并配置 OpenAI 隧道。
2. 在项目目录运行 `codexpro start`。
3. 在 ChatGPT 中连接隧道并打开工作区。

仅授权所需的项目目录与权限。Full Bash 不是操作系统沙箱。

## 文档

| 指南 | 内容 |
| --- | --- |
| [安装指南](GETTING_STARTED.md) | 安装、连接和使用 |
| [功能参考](FEATURES.md) | 工具、权限、配置及限制 |
| [工作流](docs/usage-workflows.md) | 编辑、验证、多项目及恢复 |
| [常见问题](FAQ_ZH.md) | 安装和使用中的常见问题 |
| [安全说明](SECURITY.md) | 信任边界、凭据及软件包校验 |
| [其他连接方式](DOMAIN_SETUP.md) | ngrok、Cloudflare、Tailscale 和本地 HTTP |
| [贡献指南](CONTRIBUTING.md) | 开发与贡献流程 |
| [更新日志](CHANGELOG.md) | 发行历史 |

除中文 README、常见问题和网站外，技术参考目前为英文。

## 许可与致谢

本项目是 [rebel0789/codexpro](https://github.com/rebel0789/codexpro) 的独立维护分支，使用 MIT 许可，分发包为 `codexpro-full`，命令为 `codexpro`。参见[贡献者](CONTRIBUTORS.md)及[许可](LICENSE)。
