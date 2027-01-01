# Agent Board for DeepSeek Harness

**Let agents decide how to work. Let aboard keep the facts.**

A persistent work ledger for AI agents. Record tasks, deliveries, verification results, and decisions. Resume work across sessions with a durable, auditable record. Shares the same ledger with aboard CLI, MCP, and Web. No agent scheduling. No workflow orchestration.

`dsh-aboard` is the native DeepSeek Harness (DSH) adapter for [Agent Board](https://github.com/boboty/agent-board/blob/main/README.md). It connects DSH sessions to the **existing `aboard mcp` server** and exposes its task-ledger operations as ordinary DSH tools (`mcp__aboard__*`). The ledger, its SQLite persistence, its semantics, and the MCP server remain owned by Agent Board.

The plugin does not add a second task store, a scheduler, an agent manager, a model selector, a workflow engine, or role authorization. It is an environment adapter: it resolves the `aboard` executable, starts one `aboard mcp` process per DSH Agent, passes that session's committed working directory, registers the canonical Agent Board Skills, and releases the child processes when the Agent or plugin goes away.

## Requirements

- **DeepSeek Harness** with the `agents`, `tools`, and `workingDirectory` services and the official MCP client bridge. This release declares `engines.dsh: ^0.4.0-rc.1` and is tested with DSH `0.4.0-rc.1` (Node `24.24.0`).
- **Node.js `>=22`**, as declared by `engines.node` (the tested DSH `0.4.0-rc.1` installation itself requires Node `24.22.3+`).
- **`aboard` 0.2.5 or newer** installed separately. Put it on `PATH`, in `~/.local/bin`, `~/go/bin`, or `~/bin`, or set `config.command` to an absolute path.
- A Git repository prepared with **`aboard init`** before using the tools in a session. Agent Board keeps its project identity in the Git common directory and its database outside the worktree.

The plugin does not download or install the `aboard` binary. This keeps installation script-free and lets Agent Board's own release and upgrade mechanism remain authoritative.

## Install

After the package is published to npm:

```sh
dsh plugin --profile web add dsh-aboard
```

Or install the prepared release tarball:

```sh
dsh plugin --profile web add ./dsh-aboard-0.1.0.tgz
```

For development from this checkout:

```sh
dsh plugin --profile web add ./dsh-plugin
```

The same bundle can be installed through the DSH **Plugins** page or through a [DSH plugin index](https://github.com/deepseek-ai/deepseek-harness/blob/main/docs/user/guide/plugin-market.md). Reload the profile or restart DSH if the running profile does not use live configuration reload.

Prepare the repository and check the CLI:

```sh
aboard version
cd /path/to/your/repository
aboard init
aboard doctor
```

Open a DSH session in that repository (or in a linked worktree of the same clone). The plugin's `aboard` row appears in Plugin Manager. On a normal DSH `dsh-base`-backed profile, the session receives:

- `mcp__aboard__create_task`, `get_task`, `list_tasks`, `update_task`, `queue_task`, `set_task_state`, `list_ready`, `reorder_ready`, `record_fact`, `list_facts`, `list_events`
- MCP resource tools for the `aboard` server
- the canonical skills `agent-board-workflow` and `agent-board-management`

The tool list is discovered from the running `aboard mcp` server; the plugin does not hard-code operation schemas or ledger behavior.

## Use

Ask DSH to work with the Board normally, or explicitly use the tool names. For example:

> Load `agent-board-management`, create an unqueued Board Task for this change, and show me the definition before anything is queued. Do not start work or set a lifecycle state.

The four task states, version checks, idempotency keys, append-only facts, DONE immutability, and error responses are exactly those of Agent Board. The plugin adds only:

- the MCP tool namespace `mcp__aboard__`;
- a default `AGENT_BOARD_ACTOR` (default `harness/dsh`);
- per-session working-directory context;
- Agent and plugin lifecycle management.

Actor labels are self-reported audit labels, not authentication. Pass an explicit `actor` in tool arguments when the default is not the right trace label. The Workflow Skill still defines who may call which operation and when; the plugin does not enforce roles.

### Tool loading

`toolLoading` defaults to `eager`. Set it to `on-demand` to expose DSH's loader tool (`mcp__aboard__load_tools`) and load the aboard tools as the session needs them. The loader and tool names are DSH's own MCP bridge behavior.

## Git, worktrees, and session context

Each Agent receives a dedicated `aboard mcp` process started with the Session's committed working directory as its `cwd`.

- **Worktrees of one clone:** Agent Board resolves its project identity from the Git common directory, so the main checkout and every linked worktree open the same Board database. A Session that moves from one worktree of the same clone to another keeps its MCP connection and tools.
- **Independent clones:** each clone has its own identity and database. Moving a Session to a different repository remounts the MCP client against the new directory.
- **Unknown Git context:** when the Git common directory cannot be determined (a non-Git directory or an unavailable Git command), moving to another directory remounts rather than assuming the old ledger is shared.
- **Cross-repository moves have one capture boundary:** DSH captures the tool surface for a model step before `agent/pre-step` listeners run. If a running Session is moved to a *different* repository, the first step after the move may not yet list the new repository's aboard tools; the following step does. Moving to another worktree of the same clone does not have this gap. Worktree creation before the session starts has no gap at all.
- **Remote execution hosts:** the bridge connects to `aboard` on the DSH Host's local machine. A Session whose committed directory is on a non-local execution host is deliberately not given a local aboard process. Local directories remain supported.
- **Directory changes:** DSH's `workspace-root/change` event triggers a new mount when needed. The plugin awaits an in-flight replacement in `agent/pre-step`, but DSH has already captured the current step's tool surface at that point; a cross-repository replacement can therefore become visible only on the following step.

## Configuration

Override the bundle row `aboard` in the profile's `cordis.patch.yml` (a later patch replaces the whole `config` value):

```yaml
- id: aboard
  config:
    command: /absolute/path/to/aboard
    actor: delegate/dsh-session
    toolLoading: eager
    startupTimeoutMs: 15000
    toolCallTimeoutMs: 60000
```

| Field | Default | Meaning |
| --- | --- | --- |
| `command` | `aboard` | Executable name or path. A bare name is resolved through `PATH`, then `~/.local/bin`, `~/go/bin`, and `~/bin`. |
| `actor` | `harness/dsh` | Default `AGENT_BOARD_ACTOR` for the child MCP server. |
| `toolLoading` | `eager` | `eager` or `on-demand`, passed through to DSH's MCP client bridge. |
| `startupTimeoutMs` | `15000` | Upper bound for establishing each MCP connection and its initial tool list. |
| `toolCallTimeoutMs` | `60000` | Timeout for one aboard tool call. |

Unknown config fields and invalid values are rejected at plugin activation with an explicit error. `command` is executed directly, never through a shell.

Set `DSH_ABOARD_DEBUG=1` in the DSH process environment to emit bridge lifecycle diagnostics to stderr.

## Failure handling and recovery

- **`aboard` missing or too old:** plugin activation fails with a message naming the required version and executable. The DSH Host and other plugins continue to run. Install or upgrade aboard, correct `command`, then reload or restart the plugin.
- **Repository not initialized:** `aboard mcp` fails to open its ledger and DSH's MCP supervisor retries. The host remains usable; once `aboard init` is run, the next retry can register the tools. A Session that already failed its reconnect budget is reattached before its next Agent step.
- **MCP process crash:** DSH's MCP client bridge reconnects automatically. Calls during the outage fail visibly (normally `MCP_SERVER_UNAVAILABLE` or `MCP_CONNECTION_CLOSED`); after reconnection the same tools work again. Calls whose outcome is unknown are not silently retried; follow the Board's idempotency rules.
- **Plugin unload or Agent disposal:** every owned MCP client, host fiber, and child process is released. This does not delete any Agent Board identity, ledger, or task data.

## What is not included

- No task scheduling, worker dispatch, workspace orchestration, model selection, role management, or multi-agent lifecycle.
- No reimplementation of task facts, state transitions, READY ordering, version checks, or idempotency.
- No bundled `aboard` binary and no install scripts. The only runtime host dependency is the DSH-provided `@deepseek-ai/dsh-mcp-client` peer.
- No browser UI of its own; DSH's standard Plugins page renders the bundle metadata, icon, and details.

## Compatibility and verification

Declared DSH range: `^0.4.0-rc.1`. Tested on macOS arm64 with DSH `0.4.0-rc.1`, Node `24.24.0`, and aboard `v0.2.5`.

See [Verification](docs/VERIFICATION.md) for the unit/integration matrix and raw outcomes, [Feasibility](docs/FEASIBILITY.md) for the DSH findings behind this design, and [Market preparation](docs/MARKET.md) for release and submission materials. Windows, DSH Desktop, and non-local execution hosts were not verified in this release's acceptance run.

## Development

```sh
cd dsh-plugin
npm test                  # pure unit tests; no installed DSH needed
npm run check             # manifest, package files, Skills, locale, and artwork checks
npm run sync:skills       # refresh bundled copies from ../workflow and ../management
npm run test:integration  # isolated DSH profiles, real aboard MCP, temporary repositories
```

Integration tests isolate `DSH_HOME`, `HOME`, Git repositories, and the aboard binary under temporary directories. They use a deterministic scripted model adapter to drive the real DSH runtime and the real `aboard` binary; they do not need a model API key or a network connection. If the repository root has `go.mod`, the tests build `aboard` from `../cmd/aboard`; otherwise set `ABOARD_BIN` to an absolute `aboard` executable. Set `DSH_BIN` if the `dsh` executable is not on `PATH`.

The plugin is plain ESM with no build step. Its bundle patches, locales, Skills, docs, and artwork are included in the npm tarball; tests are excluded by `files`.

## License

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The bundled Skills are verbatim copies of Agent Board's canonical Skills; their source files and hashes are recorded in `skills/manifest.json`.
