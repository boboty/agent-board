# Agent Board operations

## Upgrade

Download the `aboard` release for your platform (currently v0.2.4), or install with Go:

```bash
go install github.com/boboty/agent-board/cmd/aboard@latest
aboard version
aboard doctor
```

Before v0.2.4, commands such as `aboard board` created and migrated the database automatically. From v0.2.4, only `aboard init` creates a ledger; ordinary commands, `doctor`, and `check` require an existing database.

Before upgrading to v0.2.4:

1. Stop any Web Board and the MCP services started for each harness. v0.2.4 clients hold a shared lock; older processes do not participate in it.
2. Upgrade the CLI, the binary referenced by MCP configuration, and the Web together rather than mixing versions on one ledger. v0.2.4 migrates existing databases to schema 4, and older binaries cannot open a migrated database.
3. Run `aboard project list` to check the ledgers, then `aboard doctor` and `aboard check` to confirm the current project still resolves.

`aboard project list` is read-only and safe before or after an upgrade; it does not create databases or apply migrations.

If `doctor` reports installed Skill content that differs from the current binary's embedded version, replace it explicitly:

```bash
aboard skill install --force
# or only one Skill
aboard skill install --force management
aboard skill install --force workflow
```

Regular `skill install` adds missing Skills and preserves installed content that differs. Skills ship inside the binary, so they only change after the binary is upgraded and the Skills are reinstalled; `aboard skill check` should report `current`. Between v0.2.3 and v0.2.4 the workflow Skill changed and the management Skill did not; running `aboard skill install` after the upgrade updates it.

## Project identity

The project identity is `agent-board.json` in this machine's Git common directory (`.git/agent-board.json` in a normal clone), outside the worktree and never committed; Board data lives in `~/.agent-board/<project_id>/board.db`. All worktrees of one local repository share the identity and Board; each independent clone runs its own `aboard init`.

## Inspect local ledgers

Run from any directory. Replace `PROJECT_ID` with the full uppercase 26-character ID from the list.

```bash
aboard project list
aboard project show PROJECT_ID
```

Both commands read existing ledgers under `~/.agent-board` without creating or migrating databases. JSON includes `project_id`, `project_name` (null for an unknown legacy name), `database_path`, and `task_count`. Ignore the count for entries with an `error`.

Only `init` creates a ledger. Ordinary access fails if a Git identity remains but its database is missing. Check the path and `database_exists` with `aboard check` so a missing history is not mistaken for an empty ledger. The database is never recreated automatically; when the old history is no longer needed, run `aboard clean` inside that project to clear the leftover identity, then `aboard init` to create a new ledger. `clean` removes the identity only when the ledger directory is verifiably gone; a directory that still exists goes through the normal checked removal path, never a guessed deletion. Stop old services before upgrading and upgrade all clients together. Ordinary access and `check` may migrate existing databases beyond older clients’ supported schema.

## Permanent removal

Stop all CLI, MCP, Web and external database clients using the target. Choose one command.

```bash
# From anywhere, remove just the ledger and leave any Git identity in place
aboard project delete PROJECT_ID

# From Git, remove the ledger shared by all worktrees and the Git identity
aboard clean
```

Both commands permanently remove all tasks, facts and events without backups or hidden copies. Append `--yes` for automation. This skips only the prompt. Identity, file and occupancy checks still run. Current clients hold shared locks. Older binaries and third-party programs do not participate in this locking protocol. Extra files, unsafe links or unrecognized SQLite sidecars stop removal. Removal is sequential. If a step fails, review the reported paths and what remains.

## Uninstall

```bash
aboard uninstall
aboard uninstall --yes
```

Uninstall targets the current user's `aboard` binary, Agent Board-managed Skills, and local Board data under `~/.agent-board/`.

Modified managed Skills are preserved by default. To explicitly authorize deleting them:

```bash
aboard uninstall --force
```

`--force` only authorizes removal of modified managed Skills; it does not imply `--yes`. Unmanaged and content-mismatched legacy Skills are preserved and reported for manual handling.
