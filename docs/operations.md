# Agent Board 运维

## 升级

```bash
go install github.com/boboty/agent-board/cmd/aboard@latest
aboard version
aboard doctor
```

如果 `doctor` 报告已安装 Skill 与当前 binary 内嵌内容不同，可显式覆盖：

```bash
aboard skill install --force
# 或只升级一个
aboard skill install --force management
aboard skill install --force workflow
```

普通 `skill install` 会补齐缺少的 Skill，并保留内容不同的已安装版本。

## 项目身份

项目身份保存在本机 Git common dir 的 `agent-board.json`（普通 clone 中为 `.git/agent-board.json`），不进入工作树、不提交；Board 数据保存在 `~/.agent-board/<project_id>/board.db`。同一本地仓库的所有 worktree 共享同一身份和 Board；独立 clone 各自运行 `aboard init`。

## 查看本机账本

在任意目录运行。将 `PROJECT_ID` 换成列表中的完整 26 位大写 ID。

```bash
aboard project list
aboard project show PROJECT_ID
```

这两个命令只读，直接查看 `~/.agent-board` 中的现有账本，不创建数据库或执行迁移。JSON 包含 `project_id`、`project_name`、`database_path` 和 `task_count`。旧库未保存名称时返回 `null`。列表中的异常项会带有 `error`，此时请忽略其任务数。

仅 `init` 新建账本。若身份仍在但数据库缺失，普通操作会报错。请先核对 `aboard check` 显示的位置和 `database_exists`，避免将缺失的历史误认为空账本。升级前请停止旧服务并统一客户端版本。普通访问和 `check` 可迁移现有数据库，旧版可能无法再打开升级后的库。

## 永久删除

先停止使用目标账本的所有 CLI、MCP、Web 和外部数据库进程。二选一执行。

```bash
# 任意目录，删除指定账本，保留可能存在的 Git 身份
aboard project delete PROJECT_ID

# Git 项目内，删除所有 worktree 共享的账本及 Git common dir 内的身份
aboard clean
```

两者均永久删除全部任务、事实与事件，不创建备份或隐藏副本。自动化调用可以追加 `--yes` 跳过交互确认，仍会核对账本身份、检查文件和占用。新版客户端持有共享锁，旧版或第三方程序不参与该锁。发现额外文件、异常链接或不确定的 SQLite 配套文件时停止，请核对报告的路径。删除分步进行，若失败请按错误信息检查已移除和保留的对象。

## 卸载

```bash
aboard uninstall
aboard uninstall --yes
```

卸载目标包括当前用户的 `aboard` binary、Agent Board 管理的 Skills，以及 `~/.agent-board/` 下的本地 Board 数据。

内容被修改过的 managed Skill 默认保留；确认要删除这些内容时：

```bash
aboard uninstall --force
```

`--force` 只授权删除 modified managed Skills，不等于 `--yes`。非 Agent Board 管理的 Skill 和不匹配的 legacy Skill 始终保留并报告。
