# 常见问题

[English](FAQ.md) · [安装指南](GETTING_STARTED.md)

## 我的 ChatGPT 账号能使用 CodexPro 吗？

需要自定义 MCP 支持及任务所需权限。账号、工作区、客户端与模型支持情况可能不同，请查看当前设置及 [OpenAI 连接指南](https://developers.openai.com/plugins/deploy/connect-chatgpt)。CodexPro 不会解锁模型或绕过用量限制。无工具的会话可使用[高级工作流](docs/usage-workflows.md)中的上下文导出功能。

## 为什么 ChatGPT 无法连接？

运行 `codexpro doctor` 和 `codexpro status`，确认运行实例、Tunnel ID、ChatGPT 工作区及受限运行密钥正确。保持 CSP 开启。

HTTP 回退模式可使用 `codexpro connection-test --root /path/to/repo`，该测试关闭修改及 Shell 工具。终端没有 MCP 请求表示连接未到达；HTTP 401 表示认证失败；2xx 表示端点已响应。Cloudflare 快速隧道的地址会在重启后变化。如果请求到达前 ChatGPT 界面报错，应在 ChatGPT 中处理。

## 为什么有权限的图片未显示？

使用明确的工作区 ID，检查实际权限、文件格式和大小，并等待截图写入完成。默认图片大小上限不超过 2 MB；显式指定上限时，原始图片数据最多为 6 MB，仍受连接器限制。仅返回元数据不能证明图片可见。不要绕过合法的访问拒绝；使用非敏感测试图片和经过脱敏的错误信息区分文件、传输与客户端显示问题。

## 能否复用连接或同时使用多个项目？

可以。保存相同的 OpenAI Tunnel ID 和项目配置，每次运行 `codexpro start`。优先使用一个实例及多个授权目录。独立并行实例必须使用不同的隧道标识及端口。见[多项目配置](GETTING_STARTED.md#multiple-projects)。

## 为什么工作区或工具不可用？

若提示工作区超出授权根目录，在设置中添加指定目录，并手动使用新配置启动。若提示未知 `workspace_id`，重新打开工作区。使用 `server_config`、`tool_surface_diagnostics` 和 `effective_policy` 检查实际权限及模式。

## 隧道断开时会怎样？

启动器可在隧道客户端退出或持续异常时恢复该子进程，不重启本地 MCP 服务。通过就绪检查后才恢复连接状态。若恢复失败，检查 `codexpro status` 和 `connection_diagnostics`。

## 如何管理钩子？

v0.36.1 提供 **Settings > Hooks** 本地命令快捷入口，以及 `codexpro hooks project status|init|add|enable|disable` 命令。创建、添加钩子不会自动授予信任；请先检查事件、可执行文件、参数和实际脚本，再确认配置的 SHA-256 指纹。禁用会撤销信任并保留配置。仍可使用 `codexpro trust hooks` 和 `codexpro hooks staged-commit`。详见[钩子说明](docs/hooks.md)。Shell 安全检查仅用于防止误操作，不是操作系统沙箱，也不能保证拦截任意动态执行或同一用户权限下的代码。

## 支持哪些 Node.js 版本？如何升级旧版？

必须使用 Node.js 22 或更高版本，推荐仍受维护的 LTS（已安装最新安全补丁的 Node.js 24 LTS）。不再支持 Node.js 20 及更早版本。[GitHub Latest](https://github.com/PracticalSwan/codexpro/releases/latest) 指向已验证的稳定版。v0.35.3 及更早版本的更新器不会强制检查引擎要求，可能安装不兼容的软件包。在不受支持的 Node.js 环境中启动旧版前，请禁用自动更新，先升级 Node.js，再使用 `--engine-strict=true --force=false` 手动安装已验证的发行包。若旧更新器已替换软件包，请升级 Node.js 后重新安装。新版更新器会在安装前及安装时检查引擎兼容性。详见 [Node.js 兼容性迁移](GETTING_STARTED.md#nodejs-compatibility-migration)。

## 为什么更新安装包后，运行中的服务版本没有改变？

已安装 CLI 的版本、已保存的项目配置和正在运行的实例是不同的状态。使用 `codexpro --version`、`codexpro status` 及已连接的 `server_config` 中的构建信息分别确认。修改设置或安装包不代表现有进程已经更新。获得授权后停止指定实例，再手动启动正确的安装版本。见[运行实例生命周期](GETTING_STARTED.md#runtime-and-profile-lifecycle)。

## 如果工具调用超时或客户端断开连接，应该怎么办？

不要假设操作失败，也不要自动重新执行。重新打开正确的工作区，查看操作回执、任务或进程状态及实际文件和远端副作用，再按支持的方式恢复。长时间的验证使用持久任务，单个长时间命令使用受管理进程。见[长时间运行工作流](docs/usage-workflows.md#long-running-work-and-recovery)。

## 为什么之前的 Bash 输出不可见？

ChatGPT 控制工具活动的分组和保留。需要详细的已保留输出时可指定 `transcript: "full"`。该参数只改变展示方式，不重新执行命令；应先查看已有结构化结果。见 [Bash 输出](docs/usage-workflows.md#bash-transcript-selection)。

## Windows 使用哪种 Bash？

自动模式优先使用 Git for Windows，不会自动切换到 WSL。可使用 `--bash-runtime native-bash` 或显式选择 `--bash-runtime wsl`，也可用 `--bash-executable` 和 `--git-executable` 指定程序路径。通过 `codexpro_self_test` 检查实际工具链。较长的内联脚本请参阅 [Bash 命令限制](docs/usage-workflows.md#bash-transcript-selection)。

## 为什么未安装 Ripgrep 仍能搜索？

服务可使用有资源上限的 JavaScript 回退实现，支持普通文本及 JavaScript 正则表达式。部分 Ripgrep 特有的语法可能有不同结果。如需 Ripgrep，请在实际启动器环境中安装或配置其路径，再验证所选搜索后端。可选索引不可用时仍可直接读取文件。见[文件访问与搜索](FEATURES.md#file-access-and-search)。

## 能否控制正在运行的 Codex 会话？

不能。显式启用 `--codex-sessions metadata` 可列出本地历史，`read` 可读取有限的历史内容。`--bash-session main --require-bash-session` 要求匹配本地 Shell 标签，而不是 Codex 会话 ID。`--no-bash` 可关闭 Shell 工具。

## 能否导入附件或检查较大的截图？

工作区写入模式下，`import_file` 仅接受包含 `download_url` 和 `file_id` 的受支持 ChatGPT 文件引用，不接受任意 URL。`view_image` 支持 PNG/JPEG/GIF/WebP，显式 `max_bytes` 上限为 6,000,000，不会缩放图片。

## 如何防止并发编辑冲突？

写入或编辑时使用 SHA-256 前置条件；较大的并行工作使用独立 Git 工作树。重试前应核对中断操作的回执。见[高级工作流](docs/usage-workflows.md)。

## 为什么密钥扫描会阻止编辑？

扫描区分新引入或重复的疑似密钥与未修改的历史内容，仅报告类别和行号，不公开值。它是启发式保护，发布前仍需审查暂存变更。

## 设置保存在哪里？

默认在 `~/.codexpro` 下：`profiles/` 保存配置，`runtime/` 保存运行记录。`CODEXPRO_HOME` 可覆盖该位置。使用 `codexpro settings` 或 `codexpro profiles list` 查看配置，密钥会被遮蔽。

## 如何停止、更新或处理中断的交接任务？

使用 `codexpro stop` 停止已验证归属的工作区实例。见[更新指南](GETTING_STARTED.md#update-or-build-from-source)和[交接工作流](docs/usage-workflows.md#handoff-workflows)。外部操作结果不明确时不可盲目重试。

## 如何卸载或重新安装？

确认全局 Node 环境、已保存的配置及运行实例的归属。仅停止目标实例，然后使用 npm uninstall -g codexpro-full。默认保留配置、信任记录和凭据，不要删除无关软件包。详见[卸载与重装](GETTING_STARTED.md#uninstall-or-reinstall)。下载发行包后校验 SHA-256；如可用，可通过 GitHub CLI 独立验证签名来源证明，启动时自动更新仅校验摘要。

## 能否安全地用于生产环境？

CodexPro 是本地开发桥，不是操作系统沙箱或共享生产授权系统。启用 Full Bash 或公开 HTTP 回退之前，请阅读[安全说明](SECURITY.md)。

发行变更记录见 [CHANGELOG.md](CHANGELOG.md)。


## 为什么已授权的图片无法显示？

确认明确的工作区 ID、有效策略、文件格式和大小，并等待截图写入完成。默认图片限制最多为 2 MB；显式 max_bytes 参数最多允许 6 MB 的原始图片数据，但仍受连接器限制。仅返回元数据不能证明图片已显示。不得绕过合法拒绝；使用不含敏感信息的测试图片和脱敏错误信息排查文件、传输或客户端渲染问题。
