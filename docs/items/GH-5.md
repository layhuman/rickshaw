---
id: GH-5
title: One documentation standard, installed by Rickshaw
issue: https://github.com/layhuman/rickshaw/issues/5
touches: lib/install.mjs, skills/rickshaw-lead, skills/rickshaw-worker, README.md, docs/design.md
depends: nothing
schema: no
---

# GH-5: One documentation standard, installed by Rickshaw

## Scope

Projects that use Rickshaw each keep their own copy of a documentation standard, and the copies drift apart. Rickshaw should hold one standard, and `rickshaw install` should put it into every project and update it, as it does with the skills.

It covers project documentation, for the developers and agents who build the project. User documentation is separate and does not belong in `docs/`.

### The standard (approved by the owner, 2026-12-23)

**Every project**

| Document | Holds |
| :--- | :--- |
| `README.md` | What it is, how to start it, links to the rest |
| `AGENTS.md` | Rules, commands and risky areas. `CLAUDE.md` only imports it |
| `docs/architecture.md` | How it works now |
| `docs/development.md` | Local setup, tests and common problems |
| `docs/decisions.md` | Product and workflow choices that later work must respect |
| `docs/adr/` | Major technical decisions, with context and consequences |
| `docs/items/` | One file per item |

**Only when needed**

| Document | When |
| :--- | :--- |
| `docs/operations.md` | It is deployed: environments, deployment, settings, how secrets are handled, recovery |
| `docs/domain-model.md` | It has complex business rules |
| `docs/api.md` | Others call its API. Lists of endpoints are generated where possible |
| `docs/design-system.md` | It has a substantial user interface |
| `docs/specs/`, `docs/plans/`, `docs/ideas/` | There is something to put in them |
| A README per service | The repository has several services |

**Rules**

- Living documents describe only what exists now. Planned work is in the tracker; history is in Git and the item files.
- One home per fact. Other places link to it.
- A document changes in the same pull request as the behaviour it describes.
- No separate principles document: rules go in `AGENTS.md`, reasons in ADRs.
- No roadmap, work log or handover files: the tracker and the item files replace them. Existing ones stay as history.
- No "start here" page: the README does that.

- No document has "secrets" in its name: rules that keep agents away from real secret files would block it. How secrets are handled goes in `docs/operations.md`.

**What goes in `docs/decisions.md`**

The test: would someone building a different item need to know this?

| Choice | Where it goes |
| :--- | :--- |
| "Version 1 has light mode only" | `docs/decisions.md` |
| "Staging comes before production" | `docs/decisions.md` |
| "Read PDFs with library A, not B, because of its licence" | An ADR |
| "The app uses port 3003" | `docs/development.md` |
| A choice that affects one item only | That item's file |

**Moving existing documents**

| Existing | Goes to |
| :--- | :--- |
| A deployment guide or runbook that also covers local setup | Local setup to `docs/development.md`, the rest to `docs/operations.md` |
| A testing and debugging guide | `docs/development.md`; problems of deployed environments to `docs/operations.md` |
| A principles document | Rules to `AGENTS.md`, reasons to ADRs |
| A guide on handling secrets | `docs/operations.md` |
| Roadmap, work log, handover notes | Stay where they are, marked as history |
| A domain document organised by version | Rewritten to describe only what is true now |

### Why these rules

A survey of the owner's projects on 2026-12-23 found:

- copies of one standard that had drifted apart;
- local setup spread over the deployment guide and the testing guide;
- a domain document of more than 1,000 lines organised by version, so nobody can tell what is true today;
- a principles document that largely repeated `AGENTS.md`;
- a decision log with 61 rows after nine days, many of which matter to one item only.

### Settle in the plan

- Where the installed file goes, and how a project adds its own documents to it.
- What happens to a project that already has its own standard.
- How `docs/decisions.md` stays short. Proposal: apply the test above, and move rows that no longer apply to `docs/decisions-archive.md`, keeping their IDs.

### Finished when

- `rickshaw install` adds and updates the standard, and never overwrites a file that was edited by hand or that the project wrote itself;
- for each document, the standard says its purpose, when it changes, and what does not belong in it;
- tests cover a new project, an upgrade, and a project that already has its own standard;
- the lead and worker skills tell agents to keep the documents it names up to date;
- nothing in it is specific to one project.

Touches `lib/install.mjs`, which overwrites files.

## Acceptance checks

- In a new project, `rickshaw install` adds `.rickshaw/documentation.md`, stamped with its version, and says which line to add to `AGENTS.md`. It does not say that if `AGENTS.md` already names the file.
- An upgrade replaces an unedited copy.
- If the file was edited by hand, or the project wrote a file of that name itself, `install` refuses before it changes anything, as it does with the skills. Only `--force` overwrites it.
- A project's own standard and its files in `docs/` and `AGENTS.md` are the same before and after.
- For each document, the standard says its purpose, when it changes, and what does not belong in it.
- The standard holds everything the owner approved in the scope, and nothing specific to one project.
- The lead and worker skills tell agents to keep the documents it names up to date.
- Tests cover a new project, an upgrade, and a project with its own standard.
- The help text, README and `docs/design.md` describe it.

## Plan

No parts: the code is small, and the text needs the same judgement as the scope. The lead builds it, and a fresh subagent reviews it, because `install` overwrites files.

**Where it goes.** The source is `standard/documentation.md`. The installed file is `.rickshaw/documentation.md`: beside the settings, so it is clear who owns it, and it cannot collide with a project's own standard in `docs/`.

**How a project adds its own documents.** In its `AGENTS.md`, under a heading "Documents": a link to the standard, then the project's own documents and its exceptions. These come before the standard. `install` never writes to `AGENTS.md`; it prints the line to add.

**A project that already has its own standard.** Nothing of it is touched. Until `AGENTS.md` names Rickshaw's file, the project's own rules apply. To move over, a person asks an agent to do it, and the standard's table "Moving existing documents" says what goes where. That is a change with its own review.

**Keeping `docs/decisions.md` short.** As proposed in the scope: a choice goes in only if someone who builds a different item needs to know it. Rows that no longer apply move to `docs/decisions-archive.md` and keep their IDs.

**The skills.**

- Lead: the plan names the documents that the change makes untrue; a brief names those a worker must update; before the handover, the lead checks that they were updated in the same branch.
- Worker: update the documents the brief names. If another one is no longer true, say so in the last commit message instead of changing it.
- Both follow the project's own rules first, and the standard where the project uses it.

**Steps:** the standard; `lib/install.mjs` and its tests; the two skills; the documents; version 0.10.0, after GH-12.

## Notes

- The user approved the plan on 2026-12-23.
- Not part of this: moving this repository's own documents to the standard. `docs/design.md` marks planned work, which the standard does not allow in a living document. That would be an item of its own.
- GH-12 changes the lead skill, the README and the design document too. It merges first; then this branch brings in main.

## Outcome

- **Changed:** `rickshaw install` adds the documentation standard as `.rickshaw/documentation.md` and updates it like the skills. It applies once a project's `AGENTS.md` links to it, and `install` prints the lines to add. The lead and worker skills say who keeps which document up to date. Version 0.10.0.
- **Also changed in `install`:** it looks for everything in its way before it writes, writes each file whole or not at all, and says what was written if it fails part-way. Even with `--force`, it does not replace a folder, write through a link to another file, or put both kinds of skills in one place.
- **Added to the approved text of the standard:** what a row in `docs/decisions.md` holds, that a new ADR replaces an old one, the meaning of four words, and two rows about moving existing documents.
- **Also fixed:** the clean-up of the tests took a worker for ended when its state file was half written.
- **Checks:** `npm test` passes on Linux: 181 of 181. The result on Windows is in the pull request. The tests with links and permissions do not run there.
- **Review:** a fresh subagent, three rounds, in throwaway projects. It found 11 points, then 5, then 3 small ones that should not stop a push. All but one are dealt with; the last fixes have not been reviewed again.
- **Not confirmed:** macOS, and how well real agents follow the new instructions in the skills.
- **Left:** a `project.json` that may not be read still gives a plain system error. This repository's own documents do not follow the standard yet.
