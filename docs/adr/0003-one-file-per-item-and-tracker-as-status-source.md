# ADR 0003: One file per item in git and tracker as live status source

Date: 2026-12-22
Status: accepted

## Context

Shared hand-edited roadmap and work-log files cause merge conflicts as soon as two people or two branches work concurrently, and quickly drift out of sync with the issue tracker. Conversely, putting detailed worker briefs and technical outcomes only in a tracker keeps them out of version control and unavailable offline or to workers in git worktrees.

## Decision

Give each fact one home:

- The tracker (GitHub Projects or YouTrack) owns priority, status, assignees, due date, labels and pre-start issue descriptions. IDs always come from the tracker so two people never collide.
- Once `rickshaw start <ID>` runs, the item gets its own file (`docs/items/<ID>.md` by default) on its feature branch holding scope, acceptance checks, `depends`, `touches`, `schema`, plan, worker briefs, notes and Outcome.
- The Outcome reaches `main` only when the item's pull request merges, so a committed Outcome on `main` serves as the proof that an item is finished (used by `rickshaw finish` and `rickshaw release`).

## Consequences

- Creating a new item in the tracker requires no pull request, and parallel items rarely touch the same files.
- There is no shared roadmap or work-log file to keep up to date; `rickshaw items --all` provides the live view, and `rickshaw-lead` catches up from earlier item files and git history.
- Status updates remain explicit through commands (`start`, `move`, `finish`, `release`) and item files are not updated automatically when tracker fields change later.
