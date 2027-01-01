# Technical feasibility

## Environment used

| Fact | Observed value |
| --- | --- |
| DSH CLI | `@deepseek-ai/dsh` `0.4.0-rc.1` |
| Node | `24.24.0` |
| Host platform | macOS arm64 |
| Running profile examined | `web` (with the installed DSH documentation and sources used read-only) |
| aboard | `v0.2.5`, built from this repository with a release version label for tests |
| Repository state | no pre-existing `dsh-plugin/` directory at the start of this work |

Official guidance used for this design: the installed `dsh-doc` plugin-development,
host-plugin, MCP-bundle, plugin-details, plugin-market, and DSH-version references;
the installed package sources for `@deepseek-ai/dsh-mcp-client`,
`@deepseek-ai/dsh-tools`, `@deepseek-ai/dsh-working-directory`,
`@deepseek-ai/dsh-agent`, `@deepseek-ai/dsh-skill`, and
`@deepseek-ai/dsh-agent-loop`; and the DSH runtime warning/startup behavior.

## Question 1: can DSH use the existing aboard MCP server as-is?

Yes. `aboard mcp` is a stdio MCP server that discovers the project from its
process working directory and exposes the Board operation catalog. DSH ships
`@deepseek-ai/dsh-mcp-client`, which connects stdio servers, discovers their tools,
and registers them as `mcp__<serverName>__<rawName>`.

A minimal probe bundle was installed into an isolated headless DSH profile. A
deterministic scripted LLM adapter in the test profile called
`mcp__aboardprobe__create_task` and then `mcp__aboardprobe__list_tasks`. Both calls
completed through the real DSH agent loop and MCP bridge, and the task was visible
through the normal `aboard` CLI. The session's system prompt contained the aboard
MCP server instructions and the shared MCP resource providers were registered.

Conclusion: no ledger operation needs to be reimplemented in the plugin. The
plugin can ship a zero-operation server adapter.

## Question 2: how does a session get its Git/worktree context?

A configuration-only bundle using a static MCP client row would start one server at
the DSH Host level with one fixed `cwd`, so it could not follow different Sessions or
worktrees. The installed MCP client exposes `McpClientHost`, whose instances are
MCP-client plugin fibers in the registering scope. The bridge also explicitly
supports independent Agent scopes reusing the same `serverName`.

The plugin therefore mounts a private MCP host below each Agent's scope and starts
one `aboard mcp` process with:

- `command`: the absolutely resolved `aboard` executable;
- `args`: `["mcp"]`;
- `cwd`: the Session's committed working directory from DSH's `workingDirectory`
  service;
- `env.AGENT_BOARD_ACTOR`: the configured actor label (default `harness/dsh`);
- no OAuth, no network endpoint, and no copied ledger data.

The host owner is a small plugin fiber under `agent.ctx`, so unloading the Agent or
the aboard plugin releases both the MCP instance and the host service. A probe
initially constructed `McpClientHost` directly on `agent.ctx`; that leaked the
service registration past plugin unload, so the implementation uses an owned child
fiber instead.

The plugin checks the Git common directory only to decide whether a move can keep
an existing connection. It does not read the ledger or recreate Agent Board's
project-identity semantics. Agent Board still performs its own discovery when the
child process opens the database.

When the Git common directory is unavailable or unknown, the plugin only reuses a
connection for the same directory. A switch to a different non-Git directory (or
any directory where Git discovery fails) remounts with the new `cwd`; two unknown
values are never treated as the same repository.

## Question 3: what happens on working-directory changes?

The installed `working-directory` service records `workspace-root/change` with the
new directory and optional execution host. The plugin listens to `session/event`
and remounts when:

- the Session enters or leaves a non-local execution host;
- the Git common directory changes (another repository);
- the current connection is absent, failed, or the directory cannot be matched.

Within one clone, moving between worktrees keeps the existing connection and tools,
because both directories have the same Git common directory and Agent Board opens
the same shared database. This path has no tool gap.

For a **different repository**, the installed agent loop captures `ToolStep`
**before** dispatching the `agent/pre-step` waterfall. The plugin can wait for an
in-flight replacement before admitting the next request, but the step's tool
surface has already been captured at that point. The first step after a
cross-repository move may therefore not list the new repository's aboard tools; the
following step does. Avoiding this completely would require keeping a stable proxy
tool generation in the plugin (reimplementing part of the DSH MCP bridge) or
blocking the host directory-change operation around an asynchronous MCP startup.
Neither is justified for V0.1's reuse-first scope; the behavior is documented and
tested.

## Question 4: can the canonical Skills travel with the plugin?

Yes. The `skill` service accepts runtime registrations with name, description,
content, source, provider, and invocation policy. The plugin registers
`agent-board-workflow` and `agent-board-management` under the `bundled` source.
The bodies are copied verbatim from the repository's canonical `workflow/SKILL.md`
and `management/SKILL.md` files by `scripts/sync-skills.mjs`; source SHA-256 and
content SHA-256 values are stored in `skills/manifest.json`.

In the isolated profile test, both Skills loaded successfully through DSH's `skill`
tool and returned their canonical bodies. A user or project Skill with the same
name still follows DSH's normal precedence rules: the runtime registration carries
DSH's runtime rank, so a project Skill outranks it in the same layer while the
runtime registration outranks user/custom entries at the same scope; the plugin
does not override that precedence.

## Question 5: which failures can stay contained?

- **Missing `aboard`:** plugin activation fails during `apply`; DSH reports the
  entry as not activated and continues hosting other entries.
- **Outdated `aboard`:** the plugin rejects it before any MCP mount. The minimum is
  `0.2.5`.
- **Uninitialized repository:** `aboard mcp` exits; DSH's MCP supervisor applies
  its own reconnect policy. After `aboard init`, a retry registers tools in the same
  Session. The plugin also reattaches a failed connection before the next Agent
  step.
- **MCP process death:** DSH's MCP supervisor reconnects; the tests kill the server
  through a controlled wrapper and verify that the next tool call succeeds after
  the supervisor's closure/reconnect window. Calls during the outage fail visibly.
- **Plugin unload/Agent disposal:** the plugin's owned fibers dispose; child
  processes are released. Ledger data is untouched.

## Risks and boundaries

- The per-session mount depends on DSH's public `McpClientHost` class and service
  names, and on the observed `workingDirectory`, `agent/created`,
  `agent/disposed`, `session/event`, and `agent/pre-step` contracts. The package
  declares `engines.dsh: ^0.4.0-rc.1`; each DSH upgrade should rerun the
  integration matrix before widening the range.
- Remote execution hosts and DSH Desktop were not exercised in this release's
  acceptance run. The code deliberately skips non-local hosts rather than bridging
  to a wrong local repository.
- A real model API was not used for acceptance. The integration harness uses a
  deterministic scripted LLM adapter (`test/fixtures/test-support`) and the real
  DSH agent loop, real MCP bridge, real `aboard` binary, and real Git repositories.
  This is stronger for reproducibility but does not measure model behavior.
- Plugin Manager renders locale/icon/detail resources through its own browser UI.
  Static checks and the installed metadata paths were verified; rendered browser
  appearance is reported separately in the verification notes.
