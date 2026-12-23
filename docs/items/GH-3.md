---
id: GH-3
title: Make the design document match what exists
issue: https://github.com/layhuman/rickshaw/issues/3
touches: docs/design.md, docs/plans/v0.1.md, README.md (the version note)
depends: none
schema: no
---

# GH-3: Make the design document match what exists

## Scope

`docs/design.md` describes planned things as if they existed. It lists the commands `context`, `roadmap` and `doctor`, and GitHub Actions that set statuses; none of these exist. Its rollout section and open questions are partly out of date, and `docs/plans/v0.1.md` is finished but does not say so.

Finished when:

- everything in the design document either exists in the current version or is clearly marked as planned;
- every command in its table is in `rickshaw help`, or marked as planned;
- the rollout section and open questions match today;
- `docs/plans/v0.1.md` says that it has been carried out.

It also names a private project in several places. List those places for the owner, because they must go before Rickshaw is ever published.

Depends on nothing. Documentation only.

## Acceptance checks

1. Everything `docs/design.md` describes exists in version 0.5.1, or is marked **Planned** where it stands, with its item if there is one. A fresh reviewer checks each statement against `lib/`, `skills/` and `rickshaw help`.
2. Every command in its table is in `rickshaw help` or marked as planned, and every command in `rickshaw help` is in the table.
3. The rollout section and the open questions match 2026-12-23. The owner confirms what the repositories cannot show.
4. `docs/plans/v0.1.md` says at the top that it has been carried out, and what came of its second trial.
5. The owner has the list of places that name a private project, and `docs/design.md` names none any more.
6. Every relative link in the changed files works, and `npm test` passes.

## Plan

One part, written by the lead, with no workers: it is one document, and the work is checking it against the code. A fresh subagent reviews it.

**How planned things are marked:** the word **Planned** at the start of the sentence, row or section, with the item: "**Planned (GH-9):** ...". The status line at the top explains this. What is planned stays in the document, because it is still the design.

| Section | Now | Change |
| :--- | :--- | :--- |
| Status line | Points to version 0.1 | Says what the document covers, and what Planned means |
| Principles, Where things live | Shared views and the roadmap are generated; one file per decision | Roadmap: planned (GH-7). Decisions: each project keeps them where its own rules say |
| How an agent catches up | `rickshaw context` | The command is dropped. Planned instead (GH-18): the lead skill tells the lead to read earlier outcomes. Today: the item file and `status` |
| Statuses | GitHub Actions and deploys set them | The command that sets each one today; Actions planned (GH-9). Staged is optional |
| Tracker adapters | Five actions; access for Actions | What `lib/trackers/index.mjs` lists; the Actions row planned (GH-9) |
| The lead | The current lead is recorded and checked | Planned (GH-17). Nothing checks it today |
| Workers | Three for each lead | Counted for each item today; for each lead planned (GH-15) |
| Starting a worker | An old text of the pasted prompt | The present one, shortened |
| Commands | `context`, `roadmap`, `doctor`; no `watch` | Remove `context` (GH-18); mark `doctor` (GH-6) and `roadmap` (GH-7) as planned; add `watch` |
| Skills | A list of one project's old skills to rewrite | The five skills that exist; `pr` planned (GH-19); the rest belongs to projects |
| Installing the core | `doctor` reports edited copies | `install` refuses to replace them |
| Setting up, Joining, Documents to write | Guides as if they existed | Planned (GH-4), and which documents exist |
| Rollout | Two items merged with 0.2 | See below |
| Open questions | Three | Ownership of risky areas goes to that project; Antigravity's app is still untried; publishing is GH-10 |

**Rollout, from the repositories on 2026-12-23:** the trial project has merged five items (GH-8, GH-24, GH-25, GH-34 and GH-39 there), and a sixth is finished on its branch. Two of them had two parts, built one after the other. Workers from Kilo and Claude Code wrote parts. Parts at the same time have not been tried. Rickshaw is also used on itself. The project on YouTrack is being set up with Rickshaw on the owner's computer (the owner, 2026-12-23). Writing to YouTrack is untried as far as this repository records (GH-8 here).

`README.md` says that two items have gone through, with one worker each. That is corrected too.

Decisions:

- `docs/plans/v0.1.md` is a record. Only its status line and a short note on the second trial change.
- The private project's name goes from `docs/design.md`, because nearly every place is rewritten anyway. The list for the owner gives file and line at commit 13596da, and never the name. The plan of 0.1, some tests' example IDs and the git history keep theirs until the owner decides (GH-10).
- The `finish` row in the table of commands belongs to GH-11.
- No new version: no command or skill changes.

## Notes

- The trial project merged its sixth item (GH-35 there) while this was written, so the design says six.
- The design's three plans without an item got one on 2026-12-23, at the owner's request: GH-17 (recording the lead), GH-18 (instead of `rickshaw context`) and GH-19 (the `pr` skill).

## Outcome

- **Changed:** `docs/design.md` marks what is not built as Planned, with its item, and its statuses, commands, skills, rollout and open questions match version 0.5.1. It no longer names a private project. `docs/plans/v0.1.md` says that it was carried out, and what became of trial 2. `README.md` has a current version note. No command or skill changed, so there is no new version.
- **Checks:** `npm test`: 102 of 102 pass. A script compared the table of commands with `rickshaw help` in both directions, and checked the relative links in the changed files and the guide.
- **Review:** a fresh subagent read the whole document against `lib/`, the skills, the issues and the trial project. No blocker, 5 should-fix and 10 nits, all corrected or answered here. The corrections were not reviewed again.
- **From the owner:** the project on YouTrack is being set up locally. The repositories do not show this.
- **Changed policy, for the owner to know:** branches are updated from `main` when needed, no longer "daily".
- **Left:** the private project is still named in one line of `docs/plans/v0.1.md`, and its ID prefix is used in `lib/config.mjs` and several tests. The git history has both. The owner has the list; GH-10 decides.
- **Found on the way:** no command or guide exists for adding a tracker adapter or launcher, and no item covers it.
