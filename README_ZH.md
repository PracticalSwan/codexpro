# CodexPro Full

通过 MCP 让 ChatGPT 使用你电脑上的本地开发工作区。

[English README](README.md) · [官方网站](https://practicalswan.github.io/codexpro/zh.html) · [GitHub Releases](https://github.com/PracticalSwan/codexpro/releases)

## 用途

CodexPro Full 将兼容的 ChatGPT MCP 客户端连接到你明确授权的本地项目。ChatGPT 可以读取项目说明、搜索代码、检查 Git 状态、在允许的范围内修改代码、运行测试和构建，并通过任务快照与恢复记录延续工作。它不是新的 AI 模型、模型代理、配额绕过工具或远程桌面。

## 快速开始

需要 Node.js 20+、Git（用于代码仓库工作流）、Windows、Linux 或 macOS（Apple Silicon 或 Intel）环境，以及 ChatGPT 自定义 MCP 应用权限。

发行版本为 0.35.0：

```powershell
npm install -g https://github.com/PracticalSwan/codexpro/releases/download/v0.35.0/codexpro-full-0.35.0.tgz
codexpro setup
codexpro doctor
codexpro start
```

在项目目录中运行设置命令，在 ChatGPT 自定义 MCP 应用中选择 Tunnel，并使用相同的 OpenAI Tunnel ID。后续可在同一目录运行 `codexpro start`，自动使用已保存配置。可为一个 Tunnel 授权多个指定项目。

0.35.0 版打开工作区时先读取全局 Codex 主目录的 AGENTS 指令，再读取项目指令。编辑前使用 `instructions_for_path` 获取嵌套指令；不得降低安全与授权约束。

0.35.0 版默认在手动启动时检查更新的稳定发行版。使用 `codexpro settings user-default --auto-update off` 关闭自动更新，使用 `on` 恢复。更新不会停止现有运行实例；安装完成后手动再次运行 `codexpro start`。

Bash 默认使用 `auto`：成功时简洁显示，失败时展开详细输出。ChatGPT 可以为单次命令指定 `transcript: "full"`、`"compact"` 或 `"auto"`，无需重启。

## Full Access 防误操作保护（0.35.0）

Full Bash 保留受信任的开发命令，同时阻止部分直接破坏性 Shell 和 Git 操作。使用 `scratch_artifact` 分配、预览及清理经过所有权验证的临时目录。MCP 根据可用能力和任务推荐相关工具，但不能保证模型一定调用，也不是操作系统沙箱。详见 [安全说明](SECURITY.md) 与 [高级工作流](docs/usage-workflows.md)。

## Testing Labs（0.35.0）

- **Counterfactual Test Lab**：在临时项目副本中进行明确指定的代码变更，检查现有测试是否能够发现变更。要求基线测试通过，不修改原项目。
- **Offline Contract Lab**：根据支持的 JSON Schema 或 OpenAPI 3.1 JSON 契约生成可复现的响应与错误样本，无需调用真实服务。

运行 `codexpro labs` 查看命令。详细用法与限制见 [Testing Labs 指南](docs/testing-labs.md)。

## 日常命令

| 命令 | 用途 |
|---|---|
| `codexpro setup` | 配置工作区和 Tunnel |
| `codexpro start` | 手动启动 |
| `codexpro status` | 检查当前运行状态 |
| `codexpro doctor` | 检查依赖和连接问题 |
| `codexpro settings` | 管理配置 |
| `codexpro stop` | 停止已验证归属的运行实例 |

选择 Minimal、Standard 或 Full 工具模式，并按需授予 Bash 和写入权限。完整 Bash 和项目测试不是操作系统沙箱，只对可信项目启用。

[安装指南](GETTING_STARTED.md) · [功能说明](FEATURES.md) · [常见问题](FAQ_ZH.md) · [安全](SECURITY.md)

CodexPro Full 是 [rebel0789/codexpro](https://github.com/rebel0789/codexpro) 的独立维护分支，使用 MIT 许可；分发包名为 `codexpro-full`，命令为 `codexpro`。
