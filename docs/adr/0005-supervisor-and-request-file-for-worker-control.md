# ADR 0005: Supervisor process and request files for started workers

Date: 2026-12-23
Status: accepted

## Context

When the lead starts a background worker with `rickshaw part --worker <name>`, the worker can crash, exhaust its quota, exceed its timeout, or go round in circles. Recording only a raw PID and killing it later from `rickshaw stop` is unsafe because the OS can reuse a PID for an unrelated process. Different worker CLIs also have different permission flags and provider rules (for example, Anthropic does not support non-Claude models in Claude Code, so GLM runs through Kilo).

## Decision

- Run each `--worker` tool (`kilo`, `claude`, `agy`) under a Rickshaw supervisor process (`rickshaw supervise` in `lib/launch.mjs`) with explicit per-run command allowlists, disabled web/MCP access where supported, and a timeout.
- Store run metadata and stop requests in the `.git` directory shared by all worktrees. `rickshaw stop <part>` writes a stop request file and waits for the supervisor to terminate the worker and its helpers; if no supervisor responds, it refuses to kill any PID directly and reports what to do.
- On Linux, mark worker subprocess environments so the supervisor can also clean up detached child processes started by the worker (including background services it started first).
- Run GLM models through Kilo rather than unsupported Claude Code overrides.

## Consequences

- `rickshaw stop` never kills an unrelated process via PID reuse, and always leaves commits and uncommitted edits intact in the worktree.
- A started worker that exits without running `rickshaw done` or `rickshaw blocked` is automatically surfaced as `blocked` with its log path; workers not started by Rickshaw cannot be tracked this way and instead show last-modified times.
- On Linux, a shared build daemon first started by a worker can be stopped with that worker. On macOS and Windows, detached background processes whose parent exited may remain running.
- Command allowlists prevent accidents rather than acting as a security sandbox.
