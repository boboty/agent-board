# Verification record

Date: 2027-01-01 (Asia/Shanghai)

## Environment

| Component | Value |
| --- | --- |
| DSH | `@deepseek-ai/dsh` `0.4.0-rc.1` |
| Node | `24.24.0` |
| Platform | macOS arm64 |
| aboard | built from this repository's `cmd/aboard`, labeled `v0.2.5` |
| Isolated host | fresh temporary `DSH_HOME`, `HOME`, profile `test`, and temporary Git repositories |

Every integration run installed the plugin into a new isolated headless DSH profile
created with `--from-default-profile headless`. No existing DSH profile or Agent
Board database was modified. The test harness strips inherited `DSH_*` variables
and points `DSH_HOME` and `HOME` at its own temporary directories.

## Commands and results

Run the npm commands from `dsh-plugin/`; run the Go core regression from the
repository root:

| Command | Result |
| --- | --- |
| `npm run check` | `dsh-aboard package checks passed` |
| `npm test` | 21 tests, 21 passed, 0 failed |
| `npm run test:integration` | 11 tests, 11 passed, 0 failed (≈45 s with isolated Go cache) |
| `npm run check` followed by `npm pack` | `dsh-aboard-0.1.0.tgz` created (26 files); package file list checked |
| `GOCACHE=/tmp/dsh-aboard-gocache go test ./...` | existing Go packages pass; no core source changes |

The integration harness uses a deterministic scripted LLM adapter in the test
profile, not a paid model endpoint. The real DSH agent loop, real DSH MCP client,
real session persistence, and real `aboard` binary are used. Assertions inspect
DSH JSON events, the raw MCP tool results, and the Board state subsequently read
through the independent `aboard` CLI.

## Unit tests (21)

- Version output parsing and SemVer precedence, including prerelease identifiers.
- Executable resolution through explicit path, `PATH`, and user-local install
  fallbacks; missing executable and outdated version diagnostics.
- Configuration defaults, documented fields, actor/command trimming, unknown-field
  rejection, and invalid values.
- Agent mount/unmount, per-Agent scope records, actor and cwd passed to aboard.
- Fresh host/MCP lifecycle on directory replacement; same-clone worktree reuse;
  cross-repository remount; remote execution host skip; multiple live Agents with
  independent processes and contexts.
- A directory change without a known Git common directory (non-Git directories,
  unavailable Git, or a Git command failure) remounts instead of reusing the old
  process; the same directory may still reuse its process.
- `awaitReady()` removes its abort listener after normal completion and after
  plugin abort; disposal during an in-flight startup releases the host once.
- Pre-step recovery of failed connections, leaving reconnecting connections to
  DSH, and waiting for an in-flight replacement before admitting a model step.
- Agent disposal and plugin disposal, including idempotent cleanup.

## Integration tests (11)

1. **Full packaged surface:** install from the npm tarball, load both canonical
   Skills through DSH's `skill` tool, call all 11 `mcp__aboard__*` operations, test
   default actor `harness/dsh`, and verify the resulting tasks, READY queue,
   reordered order, state, Facts, and audit events via the `aboard` CLI.
2. **On-demand tool loading:** configure `toolLoading: on-demand`, verify the
   initial agent tool list has `mcp__aboard__load_tools` but not the unloaded task
   tools, load named tools, create/list a task, and verify it through the CLI.
3. **Worktree sharing and clone isolation:** create a task in the main checkout;
   read and create tasks in a linked worktree; verify the same Board database and
   task IDs; verify an independent initialized clone starts empty.
4. **Cross-repository context change:** move a live Session with DSH's
   `workingDirectory.set` from one initialized repository to another; a host
   helper step occupies the first post-move step, then subsequent MCP calls
   create and list tasks in the new repository and the result is checked with the
   CLI. DSH's capture-before-`agent/pre-step` ordering is established from the
   installed DSH source; this integration test does not assert a timing-dependent
   absence of tools on the first post-move step.
5. **Same-clone worktree move:** move a live Session from the main checkout into a
   linked worktree; create and list tasks immediately and verify both tasks
   through the shared ledger. Connection reuse itself is asserted by the
   runtime unit test for an equal Git common directory; the integration test
   verifies the observable shared-ledger and immediate-tool behavior.
6. **Dependency failures:** plugin activation with a missing executable and with an
   outdated `v0.2.4` executable; DSH exits successfully with the scripted response,
   the plugin's diagnostics name the failure, and the host is not stopped.
7. **Host `mcp-manager` coexistence:** mount `@deepseek-ai/dsh-mcp-manager` at the
   Host plane, as the Web profile does, so the global `mcpClientHost` service is
   already provided; then call `mcp__aboard__list_tasks`. This reproduces the real
   Web failure where the per-Agent host construction collided with the Host
   service, and verifies that per-Agent MCP mounting still succeeds.
8. **Initialization recovery:** start in a Git repository without `aboard init`;
   initialize the ledger during the same turn through a host helper; after the
   MCP supervisor's retry, create and list a task.
9. **Crash recovery:** run a controlled wrapper around aboard that terminates its
   MCP child; DSH's MCP supervisor reconnects; the next task call succeeds and the
   pre-crash state is retained.
10. **Lifecycle reversibility:** install `0.1.0` from tarball; upgrade to `0.1.1`
   built from a temporary package copy; remove the bundle and verify the profile
   manifest no longer selects it and DSH still starts; reinstall `0.1.0` and verify
   tools work again.
11. **Compatibility refusal:** a temporary package copy declaring
   `engines.dsh: >=9.0.0` is refused by DSH before installation/activation and is
   not added to the profile.

## Real Web profile verification

An isolated custom profile was created from the shipped `web` template (not the
headless template), installed with the packaged plugin and a deterministic
scripted model provider, and booted with `dsh --profile webverify --no-open
--port 3099`. This real Web composition includes the Host-plane `mcp-manager`
row, the `standard` Agent preset, and the transport/session controller.

Through the real Web API (`/connect`, `/api/session/create`, and
`/api/session/prompt`), a session was created in an initialized temporary Git
repository and prompted to list its aboard tasks. Observed results:

- The Host debug log recorded `agent/created`, then `mounting aboard` and
  `ready ...: connected toolCount=11`.
- The session's `request/header` contained 50 tools, including all 11
  `mcp__aboard__*` tools.
- The session called `mcp__aboard__list_tasks`; the persisted `tool/result`
  contained the real ledger task JSON created with the `aboard` CLI
  (`"title":"Web MCP verification task"`).
- The turn ended with `reason.kind = completed`.

No existing DSH profile, live Web session, or Agent Board database was modified.
The temporary Web host, profile, ledger, and repository were removed afterward.

## Packaged resources

The npm tarball was listed and checked for:

- `index.js`, `src/` implementation, `cordis.patch.yml`
- `locale/en.json`, `locale/zh.json` with title, description, and detail paths
- `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `docs/preview.svg`
- `skills/agent-board-workflow.md`, `skills/agent-board-management.md`,
  `skills/generated.js`, `skills/manifest.json`
- `icon.svg`, both READMEs, `CHANGELOG.md`, `LICENSE`, `NOTICE`

The package has no runtime `dependencies`, no `optionalDependencies`, no install
scripts, and no `prepack` hook that would reference files not packaged into an
unpacked tarball. The only peer dependency is the DSH-provided
`@deepseek-ai/dsh-mcp-client`. Tests, `market/`, and `scripts/` are outside the npm
file list.

The Skills copied into `skills/` are checked against the canonical
`workflow/SKILL.md` and `management/SKILL.md` by SHA-256 and direct body comparison.
The localized metadata and detail documents were checked statically for plain-text
titles/descriptions, existing relative detail files, valid one-image detail lines,
and image existence/size limits.

## What this verification does not claim

- No real third-party model was called. The acceptance harness is deterministic and
  drives the real DSH runtime; model behavior and prompt quality remain outside
  this test scope.
- Windows, DSH Desktop, and DSH versions outside the declared range were not run.
  The package declares `engines.dsh: ^0.4.0-rc.1`; the compatibility refusal was
  tested with an intentionally incompatible range.
- A non-local execution host was tested only by unit-level context assertions; no
  remote execution-host integration was run. Multiple live Agents are also covered
  at unit level rather than through a real subagent tree.
- Browser rendering of the Plugin Manager row, icon, localized description, and
  detail page was not visually inspected in this run. Packaging and metadata paths
  were verified; the final acceptance report records the remaining visual limits.
- This delivery did not publish to npm, push a tag, or open a DSH Market pull
  request. Those require maintainer authorization and are listed in
  [MARKET.md](MARKET.md).

## Cleanup

Temporary integration runs are created under the system temporary directory and
removed by each test's `after` hook. The plugin never deletes Board identities,
ledgers, tasks, or user configuration.
