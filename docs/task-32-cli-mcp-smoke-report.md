# Task #32 DONE immutability CLI/MCP smoke report

- **Validation commit:** `ba3364780a7501ecbf0c2650b68c07268e4ca79f` (`Freeze completed task contracts`)
- **Scope:** Independent temporary test Boards/databases; no existing project Board was used or changed.
- **Interfaces:** Official `aboard` CLI and the real stdio MCP interface.

## Operations and results

| Operation | CLI | stdio MCP |
|---|---|---|
| Change a DONE Task definition | Rejected with `TASK_DONE_IMMUTABLE` | Rejected with `TASK_DONE_IMMUTABLE` |
| Move a DONE Task back to `IN_PROGRESS` | Rejected with `TASK_DONE_IMMUTABLE` | Rejected with `TASK_DONE_IMMUTABLE` |
| Append a Fact to a DONE Task | Succeeded | Succeeded |
| Correct reason with `DONE → DONE` | Succeeded | Succeeded |
| Create a new Task and associate the replaced Task with a `replaces` Fact | Succeeded | Succeeded |

## Evidence and limits

Evidence source: the prior session's 2026-10-19 tool-execution record summary for the Task #32 smoke run. The temporary Boards, databases, and raw command/tool outputs were cleaned up after that run; no raw logs were retained. This report records the summarized results and does not claim to reproduce or preserve raw logs. The run summary also records that the temporary setup was isolated from existing project Boards and cleaned up.
