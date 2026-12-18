# Changelog

Notable changes to Agent Board. Versions follow semantic versioning; each release is published from an annotated `v*` Git tag through the Release workflow.

## [Unreleased]

- `aboard doctor` no longer says a missing database is created by ordinary commands. It reports that the database is not recreated automatically and points to `aboard clean` plus `aboard init`.
- `aboard clean` now clears a leftover Git identity whose ledger directory is already gone, instead of failing. It removes only the identity, and only after confirming the directory is absent and the identity still matches. A ledger directory that exists but cannot be read still goes through the normal checked removal path and keeps the identity on failure.

## [0.2.4] - 2026-12-18

Baseline commit `48ca653`. This release makes the local ledger an explicit, inspectable object and stops ordinary commands from creating databases implicitly.

### Added

- `aboard project list` and `aboard project show PROJECT_ID`: read-only inspection of existing ledgers under `~/.agent-board`. They never create a database or apply migrations. Output includes `project_id`, `project_name` (null for legacy ledgers without a stored name), `database_path`, and `task_count`; entries that cannot be read carry an `error`.
- `aboard project delete PROJECT_ID [--yes]`: remove one ledger by full ID while leaving any Git identity in place.
- DONE immutability as a ledger invariant: `update_task` rejects substantive definition changes on a DONE Task, and `set_task_state` rejects transitions away from DONE. An audited `DONE → DONE` state-reason correction and append-only Facts remain allowed.
- Schema migration 4 stores the project name on the Board record.
- CLI, MCP, and Web clients hold a shared lock on the project directory. Ledger removal takes a nonblocking exclusive lock, verifies the project identity and SQLite sidecar files, and refuses to proceed while clients or external SQLite connections are using the files.

### Changed

- `aboard init` is now the only command that creates a Board database. Ordinary commands, `doctor`, and `check` require an existing database; a present Git identity with a missing database is reported as an error instead of producing an empty ledger.
- `aboard clean` deletes through the same checked path as `project delete` (identity, file, and occupancy checks) rather than deleting the data directory wholesale.
- The Workflow Skill defines post-DONE Git cleanup (worktree removal, local branch deletion, retained-resource reporting) and clarifies DONE/decision fact handling; DONE immutability is described as a ledger identity invariant, not role authorization.
- READMEs default to English, with aligned Chinese quick starts and a bilingual whitepaper.

### Upgrade notes

- Stop old Web and MCP services before upgrading, then upgrade every client (CLI, MCP configuration, Web) together. v0.2.4 migrates existing ledgers to schema 4; an older binary cannot open a migrated database.
- If a Git identity remains but its database is missing, commands now fail. Check `aboard check` and `aboard project list` before assuming an empty ledger.
- Existing installations: after upgrading, `aboard skill check` reports `different` for the workflow Skill; run `aboard skill install` to update it. Use `--force` only for locally modified copies, and only with explicit intent.

## [0.2.3] - 2026-10-12

- Workflow Skill: RC delta re-verification and evidence reuse rules; installation and first-Task guides reworked.

## [0.2.2] - 2026-10-06

- Web Board: clearer fact recorder and provenance display.

## [0.2.1] - 2026-10-04

- Workflow Skill: verification resource cleanup for PASS, RC, BLOCKED, and interruption.
- Added the tag-driven GitHub Release workflow and clarified Apache-2.0 attribution notices.

## [0.2.0] - 2026-10-03

- Structured `delivery` and `verification` fact semantics: `baseline`, `fingerprint`, `verdict`, optional `accepted_commit`.
- Structured fact provenance (`role`, `session`, `harness`, `model`).
- Separated Verifier PASS from Human acceptance.

## [0.1.3] - 2026-10-03

- Project identity is local to each Git clone: worktrees share one Board, independent clones initialize separately.

## [0.1.2] - 2026-10-02

- Human-readable project name in identity v2 (`aboard init --name`).

## [0.1.1] - 2026-10-02

- `aboard doctor` output unified in English.
- Public installs report the real module version.
- `aboard skill install --force` for explicit Skill upgrades.
- `aboard clean` and `aboard uninstall`.

## [0.1.0] - 2026-10-02

- First public release: local-first shared task ledger with four explicit Task states, READY ordering, Facts, and audit history across CLI, MCP, and Web.
