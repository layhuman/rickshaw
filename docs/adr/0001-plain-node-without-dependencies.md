# ADR 0001: Plain Node.js without dependencies or shell wrappers

Date: 2026-12-22
Status: accepted

## Context

Rickshaw is installed as a CLI tool across repositories written in different languages and run on Linux, WSL, macOS and native Windows. Using Bash scripts breaks native Windows; adding third-party npm dependencies creates install friction, lockfile churn and supply-chain risk for a small workflow tool; invoking `git` or `gh` through a shell creates quoting and injection hazards across platforms.

## Decision

Write the `rickshaw` CLI in plain ES-module Node.js (>= 22) with zero runtime dependencies. Store project and local configuration in JSON so Node parses it natively. Invoke `git`, `gh` and worker CLIs directly without a shell (`execFileSync` / `spawn`).

## Consequences

- Any project using Rickshaw needs Node 22 or newer installed, even if the project itself uses another language.
- Installing and testing require no dependency download step and behave consistently across Linux, WSL and Windows.
- Features that would normally use a library (argument parsing, HTTP requests, YAML/frontmatter inspection, testing) use Node's built-in modules (`node:util`, `node:test`, `fetch`) or small, self-contained helpers in `lib/`.
