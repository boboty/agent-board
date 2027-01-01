# Submit `dsh-aboard` to DSH Market

This document is a submission draft. Publishing to npm, pushing a tag, and opening the pull request are maintainer actions and were not performed by this delivery.

## Catalog target

The DSH Market app reads the curated [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) registry. Open a pull request there that adds one file:

`data/plugins/boboty__agent-board--dsh-plugin.yml`

Use the contents of [`awesome-dsh-plugin.yml`](awesome-dsh-plugin.yml) as that file.

Suggested pull request title:

`Add dsh-aboard: persistent work ledger for AI agents through aboard MCP`

Suggested pull request body:

```md
Adds `dsh-aboard`, the native DSH adapter for Agent Board — a persistent work ledger for AI agents. Record tasks, deliveries, verification results, and decisions; resume work across sessions with a durable, auditable record.

- Shares the same ledger with aboard CLI, MCP, and Web. No agent scheduling. No workflow orchestration.
- Reuses the existing `aboard mcp` server; no ledger or workflow semantics are reimplemented.
- Exposes all 11 aboard MCP operations as `mcp__aboard__*` tools in each Agent scope.
- Gives each Session its committed working directory, so linked Git worktrees share the same Agent Board ledger.
- Registers the canonical `agent-board-workflow` and `agent-board-management` Skills.
- Requires `aboard` 0.2.5+ and DSH 0.4.x; no install scripts or runtime npm dependencies beyond the host MCP client peer.

Validation: 11 isolated DSH integration tests and 21 unit tests pass on DSH 0.4.0-rc.1 with aboard 0.2.5.
```

## Release assets

- npm package: `dsh-aboard@0.1.0` (Apache-2.0)
- GitHub release tag: `dsh-aboard-v0.1.0`
- release asset: `dsh-aboard-0.1.0.tgz`
- curated-list icon: `market/icon-180.png` (GitHub-hosted PNG, required by the catalog)
- package icon and plugin detail: `icon.svg`, `docs/DETAIL.md`, `docs/DETAIL.zh.md`, `docs/preview.svg`

## Custom index (optional)

DSH can also consume a format-1 plugin index. Use the npm source after `dsh-aboard@0.1.0` exists:

```json
{
  "format": 1,
  "title": { "en": "Agent Board plugins", "zh": "Agent Board 插件" },
  "plugins": [
    {
      "name": "dsh-aboard",
      "title": "Agent Board",
      "description": "DeepSeek Harness adapter for Agent Board — a persistent work ledger for AI agents. Record tasks, deliveries, verification results, and decisions. Resume work across sessions with a durable, auditable record. Shares the same ledger with aboard CLI, MCP, and Web. No agent scheduling. No workflow orchestration.",
      "icon": "https://raw.githubusercontent.com/boboty/agent-board/main/dsh-plugin/market/icon-180.png",
      "author": "Agent Board contributors",
      "homepage": "https://github.com/boboty/agent-board/tree/main/dsh-plugin",
      "repository": {
        "url": "https://github.com/boboty/agent-board",
        "directory": "dsh-plugin"
      },
      "versions": [
        {
          "version": "0.1.0",
          "publishTimestamp": 1798774800,
          "source": { "type": "npm" },
          "engines": { "dsh": "^0.4.0-rc.1" }
        }
      ]
    }
  ]
}
```

Replace `publishTimestamp` with the actual npm publish time (Unix seconds). The curated-list entry above is the primary DSH Market submission; this index is an optional direct index source.
