# Agent Board for DeepSeek Harness

**Let agents decide how to work. Let aboard keep the facts.**

为 AI 智能体提供持久化工作账本，记录任务、交付、验收与决策事实，支持跨会话工作恢复和历史追溯。与 aboard CLI、MCP、Web 共享同一份账本。不调度智能体，不编排工作流。

`dsh-aboard` 是 [Agent Board](https://github.com/boboty/agent-board/blob/main/README.zh-CN.md) 的 DeepSeek Harness（DSH）原生适配插件。它把 **既有的 `aboard mcp` 服务器**接入 DSH 会话，并将其任务账本操作以普通 DSH 工具（`mcp__aboard__*`）暴露出来。账本、SQLite 持久化、接口语义和 MCP 服务器仍由 Agent Board 独占实现。

插件不增加第二套任务存储，也不引入任务调度、智能体管理、模型选择、工作流引擎或角色授权。它只承担环境适配：定位 `aboard` 可执行文件，为每个 DSH Agent 启动独立的 `aboard mcp` 进程并传入该会话已提交的工作目录，注册 Agent Board 的权威 Skills，并在 Agent 或插件卸载时释放子进程。

## 环境要求

- **DeepSeek Harness**：需要提供 `agents`、`tools`、`workingDirectory` 服务和官方 MCP 客户端桥接。本版本声明 `engines.dsh: ^0.4.0-rc.1`，已用 DSH `0.4.0-rc.1`（Node `24.24.0`）验证。
- **Node.js `>=22`**（由 `engines.node` 声明；本次验证的 DSH `0.4.0-rc.1` 安装本身要求 Node `24.22.3+`）。
- **`aboard` 0.2.5 或更高版本**，单独安装。可以位于 `PATH`、`~/.local/bin`、`~/go/bin` 或 `~/bin`，也可以通过 `config.command` 指定绝对路径。
- 使用工具前，目标 Git 仓库需执行 **`aboard init`**。Agent Board 将项目身份保存在 Git common dir，将账本数据库放在工作树之外。

插件不会下载或安装 `aboard` 二进制。这样安装过程无需构建脚本，也保留 Agent Board 自己的发布与升级机制作为唯一权威。

## 安装

npm 发布后：

```sh
dsh plugin --profile web add dsh-aboard
```

或安装准备好的 Release tarball：

```sh
dsh plugin --profile web add ./dsh-aboard-0.1.0.tgz
```

从当前仓库开发安装：

```sh
dsh plugin --profile web add ./dsh-plugin
```

也可以通过 DSH **Plugins** 页面或 [DSH 插件索引](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/user/guide/plugin-market.zh.md)安装。如果当前 profile 未启用实时配置重载，请重新加载 profile 或重启 DSH。

准备仓库并检查 CLI：

```sh
aboard version
cd /path/to/your/repository
aboard init
aboard doctor
```

在该仓库（或同一 clone 的 linked worktree）中打开 DSH 会话。Plugin Manager 中会出现名为 `aboard` 的插件行。在常规 `dsh-base` 系 profile 中，会话会获得：

- `mcp__aboard__create_task`、`get_task`、`list_tasks`、`update_task`、`queue_task`、`set_task_state`、`list_ready`、`reorder_ready`、`record_fact`、`list_facts`、`list_events`
- `aboard` 服务器的 MCP 资源工具
- 权威 Skills：`agent-board-workflow` 与 `agent-board-management`

工具列表由运行中的 `aboard mcp` 动态发现；插件不硬编码操作 schema，也不实现账本逻辑。

## 使用

可以按平常方式让 DSH 管理 Board，或直接指定工具名。例如：

> 加载 `agent-board-management`，为这次变更创建一个未入队的 Board Task，并在任何入队操作前给我看定义。不要开始实现，也不要设置生命周期状态。

四种任务状态、版本检查、幂等键、只追加 Facts、DONE 不可变性和错误响应都与 Agent Board 完全一致。插件只增加：

- MCP 工具命名空间 `mcp__aboard__`；
- 默认 `AGENT_BOARD_ACTOR`（默认 `harness/dsh`）；
- 按会话的工作目录上下文；
- Agent 与插件生命周期管理。

`actor` 是自报的审计标签，不是身份认证。当默认标签不能正确表示执行者时，请在工具参数中显式传入 `actor`。谁可以调用哪个操作、何时调用，仍由 Workflow Skill 定义；插件不强制执行角色规则。

### 按需加载工具

`toolLoading` 默认为 `eager`。设为 `on-demand` 后，DSH 会提供加载工具（`mcp__aboard__load_tools`），由会话按需加载 aboard 工具。加载器及工具名行为来自 DSH 自己的 MCP 桥接。

## Git、worktree 与会话上下文

每个 Agent 都会获得独立的 `aboard mcp` 进程，其 `cwd` 是该会话已提交的工作目录。

- **同一 clone 的 worktree：** Agent Board 从 Git common dir 解析项目身份，因此主工作树和所有 linked worktree 打开同一个 Board 数据库。会话在同一 clone 的主工作树与 linked worktree 之间切换时，MCP 连接和工具保持不变。
- **独立 clone：** 每个 clone 有独立身份和数据库。会话移动到另一个仓库时，会针对新目录重新挂载 MCP 客户端。
- **Git 上下文未知：** 无法确定 Git common dir 时（非 Git 目录或 Git 命令不可用），会话切换到另一个目录会重新挂载，而不是假设仍共享旧账本。
- **跨仓库移动存在一个采集边界：** DSH 在运行 `agent/pre-step` 监听器之前采集当前步骤的工具体系。若运行中的会话被移动到**另一个仓库**，切换后的第一个步骤可能还看不到新仓库的 aboard 工具，下一步即可使用。移动到同一 clone 的其他 worktree 没有此间隙；会话启动前已在 worktree 中也没有间隙。
- **远程执行主机：** 桥接连接的是 DSH Host 本机上的 `aboard`。会话的已提交目录位于非本地执行主机时，插件不会错误地挂载本机 aboard 进程。本地目录受支持。
- **目录变更：** DSH 的 `workspace-root/change` 事件会在需要时触发重挂载。插件会在 `agent/pre-step` 中等待正在进行的替换，但 DSH 此时已经采集了当前步骤的工具体系；因此跨仓库替换可能只能从下一步起可见。

## 配置

在 profile 的 `cordis.patch.yml` 中覆盖 bundle 的 `aboard` 行（后应用的 patch 会替换整个 `config` 值）：

```yaml
- id: aboard
  config:
    command: /absolute/path/to/aboard
    actor: delegate/dsh-session
    toolLoading: eager
    startupTimeoutMs: 15000
    toolCallTimeoutMs: 60000
```

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `command` | `aboard` | 可执行文件名或路径。仅给出名称时依次查找 `PATH`、`~/.local/bin`、`~/go/bin`、`~/bin`。 |
| `actor` | `harness/dsh` | 传给子 MCP 服务器的默认 `AGENT_BOARD_ACTOR`。 |
| `toolLoading` | `eager` | `eager` 或 `on-demand`，透传给 DSH MCP 客户端桥接。 |
| `startupTimeoutMs` | `15000` | 建立 MCP 连接并完成首次工具列表同步的时间上限。 |
| `toolCallTimeoutMs` | `60000` | 单次 aboard 工具调用的超时时间。 |

未知配置字段或非法值会在插件激活时被明确拒绝。`command` 直接执行，不经过 shell。

在 DSH 进程环境中设置 `DSH_ABOARD_DEBUG=1` 可将桥接生命周期诊断输出到 stderr。

## 失败处理与恢复

- **`aboard` 缺失或版本过旧：** 插件激活失败，错误信息会指出所需版本和可执行文件；DSH Host 和其他插件继续运行。安装或升级 aboard、修正 `command` 后，重新加载或重启插件即可。
- **仓库尚未初始化：** `aboard mcp` 无法打开账本，DSH 的 MCP supervisor 会重试，Host 仍可使用。执行 `aboard init` 后，下一次重试即可注册工具。已经耗尽重连预算的会话会在下一个 Agent 步骤前被重新挂载。
- **MCP 进程崩溃：** DSH 的 MCP 客户端桥接会自动重连。中断期间的调用会显式失败（通常为 `MCP_SERVER_UNAVAILABLE` 或 `MCP_CONNECTION_CLOSED`）；重连后同一批工具恢复可用。结果未知的调用不会被静默重试，请遵守 Board 的幂等键规则。
- **插件卸载或 Agent 释放：** 所有由插件持有的 MCP 客户端、host fiber 和子进程都会被释放。不会删除 Agent Board 的项目身份、账本或任务数据。

## 不包含的内容

- 不包含任务调度、Worker 派发、workspace 编排、模型选择、角色管理或多智能体生命周期。
- 不重新实现任务 Facts、状态转换、READY 排序、版本检查或幂等性。
- 不捆绑 `aboard` 二进制，也不带安装脚本。唯一的运行期宿主依赖是 DSH 提供的 peer：`@deepseek-ai/dsh-mcp-client`。
- 不自带浏览器 UI；DSH 标准 Plugins 页面负责展示 bundle 元数据、图标和详情。

## 兼容性与验证

声明的 DSH 范围为 `^0.4.0-rc.1`。已在 macOS arm64、DSH `0.4.0-rc.1`、Node `24.24.0`、aboard `v0.2.5` 上验证。

单元/集成测试矩阵和原始结果见 [验证记录](docs/VERIFICATION.md)，设计依据见 [技术可行性](docs/FEASIBILITY.md)，发布与提交材料见 [Market 准备](docs/MARKET.md)。本版本的验收未验证 Windows、DSH Desktop 以及非本地执行主机。

## 开发

```sh
cd dsh-plugin
npm test                  # 纯单元测试，不依赖已安装的 DSH
npm run check             # 检查 manifest、打包文件、Skills、locale 与 artwork
npm run sync:skills       # 从 ../workflow 与 ../management 更新内置 Skill 副本
npm run test:integration  # 隔离 DSH profile、真实 aboard MCP、临时 Git 仓库
```

集成测试将 `DSH_HOME`、`HOME`、Git 仓库和 aboard 二进制全部隔离在临时目录中。测试用确定性的脚本化模型适配器驱动真实 DSH 运行时与真实 `aboard` 二进制，不需要模型 API Key，也不需要网络。如果仓库根目录存在 `go.mod`，测试会从 `../cmd/aboard` 构建 aboard；否则请将 `ABOARD_BIN` 指向绝对路径的 `aboard` 可执行文件。若 `dsh` 不在 `PATH` 中，可设置 `DSH_BIN`。

插件为纯 ESM，无需构建步骤。bundle patch、locale、Skills、文档和 artwork 均包含在 npm tarball 中；测试文件由 `files` 排除。

## 许可证

Apache-2.0。详见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。内置 Skills 是 Agent Board 权威 Skill 的逐字副本，源文件与哈希记录在 `skills/manifest.json`。
