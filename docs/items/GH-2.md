---
id: GH-2
title: Guide for the person who steers the work
issue: https://github.com/layhuman/rickshaw/issues/2
touches: docs/guide.md, README.md, docs/design.md (one row)
depends: none
schema: no
---

# GH-2: Guide for the person who steers the work

## Scope

The person who steers the work has no guide. The README explains the setup and the design document explains the reasons, but neither shows what working this way is like.

Write a short guide in `docs/` for the person who steers, readable without knowing the design document. It covers:

- a day with Rickshaw, from choosing an item to a finished one, alone and in a team;
- how to write a good item, with one good and one bad example;
- choosing between live and planned work, and between workers;
- what to look at when approving a plan, a push and a merge;
- following workers, and what to do when one is stuck;
- ideas, experiments and releases, briefly.

Finished when:

- the README links to it;
- every command and behaviour in it matches the current version;
- the owner has read it and says that it answers their questions.

Depends on nothing. No risky area, documentation only.

## Acceptance checks

- `docs/guide.md` exists and covers each of the six points in the scope.
- It can be followed without `docs/design.md`: every Rickshaw word is explained where it first appears.
- It has one good and one bad example of an item, and says what makes the difference.
- `README.md` links to it.
- Every command, option, status and behaviour in it matches version 0.5.1. A fresh reviewer checks each against `rickshaw help`, `lib/` and `skills/`.
- Every relative link in it works.
- `npm test` passes.
- The owner has read it and says that it answers their questions. Only the owner can confirm this, before the push.

## Plan

One part, written by the lead, with no workers. It is one text that needs one voice, and most of the effort is checking it against the code.

1. Write `docs/guide.md`, about 150 to 200 lines, in this order:
   1. Your part and the agents' part, with the few words needed: item, lead, worker, part.
   2. A day alone: one invented item from "Lead the next item" to finished, showing what you say, what you get back and where you decide.
   3. What is different in a team: claiming, handing an item over, reviews.
   4. Writing a good item: a bad example, a good one, and why.
   5. Live or planned, and which worker.
   6. Approving a plan, a push and a merge: a short list of what to look at for each.
   7. Following workers, and a table for one that is stuck: what you see, what it means, what to say to the lead.
   8. Ideas, experiments and releases, briefly.
2. Link to it from the README, near the top and under "Use".
3. In `docs/design.md`, link the "Overseer guide" row to it. The rest of that document belongs to GH-3.
4. A fresh subagent reviews it for accuracy and for a reader who is new to Rickshaw.
5. The owner reads it, and it is corrected until it answers their questions.

Decisions:

- Setup, settings and joining stay in the README and GH-4. The guide links there and does not repeat them.
- The examples use an invented shop project, never a real one.
- No new version: no command or skill changes.

## Notes

Where the design document is ahead of the code. The guide must follow the code:

- No GitHub Action changes a status. In Review, Merged, Staged and Live change only when a command runs.
- `context`, `roadmap` and `doctor` do not exist.
- Nothing checks that there is only one lead.
- No command stops a running worker. A started worker ends by itself or at its time limit (60 minutes by default), and `return` refuses while the part is running.
- A worker started from a pasted prompt that stops without a signal still shows as running. Only a started worker is noticed.

## Outcome

- **Changed:** new `docs/guide.md`, linked from `README.md` (twice) and from the "Overseer guide" row in `docs/design.md`. No command or skill changed, so there is no new version.
- **Checks:** `npm test` passes. The relative links resolve. The advice for a lost worker that was started by hand (`blocked` in its folder, then `return`) was tried in a throwaway project.
- **Review:** a fresh subagent checked every claim against `lib/`, the help text and the skills. It found 14 problems, mostly in the advice for stuck workers. All were corrected. The corrected text was not reviewed a second time.
- **Not tried:** the guide's descriptions of a real tracker, worker or release come from reading the code and the skills.
- **Added after the review, at the owner's questions:** "Problems found along the way" and "Does it need an idea stage first?". A fresh reviewer has not seen them.
- **Owner:** asked to read the guide first, and then approved the push.
- **Left:** nothing in this item.
- **Found on the way, now items of their own:** `finish` leaves the local main branch behind origin, so the next `start` refuses until it is updated (GH-11); no command stops a started worker (GH-12); a worker started by hand or by the lead's own tool that stops without a signal shows as running (GH-13).
