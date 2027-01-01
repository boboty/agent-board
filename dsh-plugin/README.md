# aboard for DSH

A native DSH plugin exposing aboard as an agent work ledger.

## Purpose

Let agents decide how to work. Let aboard keep the facts.

The plugin exposes the existing aboard ledger capabilities to agents running in DSH. It does not schedule agents, select models, orchestrate workflows, or require multi-agent collaboration.

## Scope

- Record and query task contracts, work events, delivery evidence, verification results, and decisions.
- Reuse the existing aboard data model, persistence, and ledger semantics wherever possible.
- Keep agent-reported claims distinguishable from recorded evidence and verification facts.
- Preserve compatibility with existing CLI, MCP, and Web access to the ledger.
- Package and release independently for free community use through DSH Market.

## Architecture constraints

- This is an independently buildable subproject within the Agent Board repository, not a new ledger implementation.
- The existing Go implementation remains the authoritative ledger backend. The integration boundary (existing MCP, CLI, or another supported interface) will be selected after a technical feasibility review.
- Do not change existing ledger contracts, default workflows, or release pipelines merely to initialize this plugin.
- No scheduling, role enforcement, or model configuration is owned by the plugin.

## Status

Planning and technical feasibility review. No installable package has been released yet. The DSH plugin API, runtime dependencies, packaging strategy, and compatibility requirements must be verified before implementation.
