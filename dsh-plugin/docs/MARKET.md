# DSH Market preparation

This document records the release preparation for version 0.1.0. The authoritative publication state is the npm registry, GitHub Releases, and the DSH Market catalog, not this file. The following items are prepared in the repository:

- `package.json` with `dsh.bundle.patch`, `engines.dsh`, exports, locale resources, and a script-free file list
- `cordis.patch.yml` row and plugin id
- English and Simplified Chinese plugin metadata, detail documents, and a feature illustration
- original `icon.svg` for DSH Plugin Manager and `market/icon-180.png` raster for the curated catalog
- `market/awesome-dsh-plugin.yml` — the one-file curated-list submission
- `market/PR.md` — submission draft and optional custom index example
- Apache-2.0 `LICENSE` and `NOTICE`
- unit tests, isolated integration tests, and this verification trail

## Preconditions

1. Maintainer authorization to publish under the `dsh-aboard` npm name and to create a GitHub release/tag.
2. The repository needs the `dsh-plugin` GitHub topic before the curated-list submission (the plugin is in a monorepo; the catalog instruction asks for the topic on the repository).
3. A clean DSH `0.4.0-rc.1` profile (or the declared compatible range) for the final release smoke test.
4. An `aboard` 0.2.5+ binary available for that smoke test.

No credentials are stored in this package. Publishing, tagging, and opening a pull request are separate maintainer actions that require remote write authorization.

## Release sequence

Run from `dsh-plugin/`:

```sh
npm run sync:skills
npm run check
npm test
npm run test:integration
npm pack
```

Expected outputs:

- `npm run check`: `dsh-aboard package checks passed`
- `npm test`: 21 passing unit tests
- `npm run test:integration`: 11 passing isolated DSH scenarios (about 45 seconds with an isolated Go cache)
- `npm pack`: `dsh-aboard-0.1.0.tgz`

Then, after review and authorization:

1. Commit the reviewed `dsh-plugin/` directory.
2. Create an annotated tag such as `dsh-aboard-v0.1.0` and a GitHub Release with the packed `dsh-aboard-0.1.0.tgz` attached.
3. Publish the same tarball to npm (`npm publish --access public`).
4. Install from both sources into a clean profile and verify:
   ```sh
   dsh plugin --profile web add dsh-aboard@0.1.0
   # or
   dsh plugin --profile web add ./dsh-aboard-0.1.0.tgz
   ```
5. Verify in **Plugins** that the title, description, icon, and detail page render in English and Chinese (see [Verification](VERIFICATION.md) for the current evidence and remaining visual checks).
6. Open the curated-list pull request using `market/awesome-dsh-plugin.yml` and `market/PR.md`.
7. Update the catalog icon URL only if the release branch differs from `main`.

## Marketplace copy

**Slogan:** Let agents decide how to work. Let aboard keep the facts.

English:

> A persistent work ledger for AI agents. Record tasks, deliveries, verification results, and decisions. Resume work across sessions with a durable, auditable record.
>
> Shares the same ledger with aboard CLI, MCP, and Web. No agent scheduling. No workflow orchestration.
>
> The `dsh-aboard` plugin connects DSH sessions to that ledger through the existing `aboard mcp` server, using each session's Git worktree context.

中文：

> 为 AI 智能体提供持久化工作账本，记录任务、交付、验收与决策事实，支持跨会话工作恢复和历史追溯。
>
> 与 aboard CLI、MCP、Web 共享同一份账本。不调度智能体，不编排工作流。
>
> `dsh-aboard` 插件通过现有 `aboard mcp` 服务器把该账本接入 DSH 会话，并使用各会话的 Git worktree 上下文。

The copy keeps the product positioning consistent across the npm package, plugin
locale, and Market metadata, and makes no claim about bundled binaries, scheduling,
or model support.

## Pack contents to verify

The npm tarball must contain `index.js`, `src/`, `cordis.patch.yml`, `locale/en.json`, `locale/zh.json`, `docs/`, `skills/`, `icon.svg`, both READMEs, `CHANGELOG.md`, `LICENSE`, and `NOTICE`. It must not contain `test/`, temporary runs, `node_modules`, or build caches.

## Catalog constraints checked during development

- `dsh.bundle` is declared; `dsh.client` is not needed because this is a Host-only plugin.
- The package is public-installable, MIT/Apache-style open source (Apache-2.0), and has real runtime code.
- The repo and `dsh-plugin` subdirectory exist; the repository is older than one day.
- Runtime host packages are peer dependencies, not bundled dependencies.
- No package install scripts are required.
- Node engine is declared, and DSH compatibility is declared with `engines.dsh`.
