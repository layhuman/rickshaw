# ADR 0002: Git branches and worktrees for worker coordination

Date: 2026-12-22
Status: accepted

## Context

Developers and teams mix different agent tools (Claude Code, Antigravity, Kilo and others) across lead and worker sessions. Tool-specific subagent APIs or proprietary state stores lock teams into one vendor and break when a session closes or hands work to another tool.

## Decision

Use git as the shared coordination layer:

- Each item gets its own branch from the main branch; each part gets its own branch (`<ID>-p<n>`) and git worktree (or branch-only with `--branch-only` for tools that create their own worktrees).
- Experiments live on `try/<name>` branches with their own worktrees and can be promoted into items via `rickshaw start <ID> --from <name>`.
- Worker signals are git branches: `ready/<part>` points at the verified work commit, and `blocked/<part>` points at an empty commit holding the worker's question.
- Part state (`running`, `ready`, `blocked`, `landed`) is derived directly from git refs and ancestry rather than stored in a separate database.

## Consequences

- Any agent tool that can edit files and run git commands can act as a lead or worker without custom integration.
- If a lead session closes or crashes, a fresh session recovers complete state with `rickshaw status <ID>`.
- Projects on Windows need short worktree paths, fixed LF line endings in `.gitattributes` and no symlinks.
- `rickshaw finish` also checks GitHub's merged pull requests because a squash merge leaves no branch ancestry in `main`.
