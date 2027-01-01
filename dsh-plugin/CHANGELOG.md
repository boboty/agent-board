# Changelog

All notable changes to `dsh-aboard` are documented here.

## 0.1.0 — 2027-01-01

### Added

- First DSH host-plugin release for Agent Board.
- Per-Session connection to the existing `aboard mcp` stdio server.
- Automatic tool discovery and exposure as `mcp__aboard__*` without reimplementing ledger operations.
- Session working-directory context, including remounting after a host working-directory change.
- Shared ledger behavior across Git worktrees through aboard's own Git common-directory discovery.
- Git-uninitialized and missing-binary failure handling without stopping the DSH host.
- Automatic reconnect through DSH's MCP client bridge and reattachment on the next Agent step after a failed connection.
- Bundled canonical `agent-board-workflow` and `agent-board-management` Skills copied from the repository.
- English and Simplified Chinese documentation, plugin metadata, artwork, and DSH Market preparation.

### Fixed

- Per-Agent MCP hosts now provide their `mcpClientHost` service in an isolated
  Cordis realm. The Web Host's host-plane `mcp-manager` already provides that
  service globally, so the previous per-Agent host construction failed in the
  real Web profile and left every Agent without `aboard` tools.
- Runtime warnings are also written to stderr, because product profiles mount no
  console exporter for `ctx.logger`; failures were previously silent in `dsh web`.
- A directory change without a known Git common directory (for example between
  non-Git directories) now remounts the MCP client instead of reusing the old
  process.
- MCP startup waits remove their abort listener after normal completion or plugin
  abort, and plugin disposal during an in-flight startup releases each host once.
- Configured actor labels have leading and trailing whitespace trimmed.

### Known limitations

- Requires `aboard` 0.2.5 or newer to be installed separately.
- Remote execution-host sessions and non-local working directories are not bridged to a local ledger.
- Moving to another worktree of the same clone keeps the MCP connection. Moving to a different repository remounts the MCP client, and the step in which the move is captured may not list the new repository's tools until the following step.
