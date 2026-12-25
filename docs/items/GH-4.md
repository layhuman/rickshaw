---
id: GH-4
title: Guides for joining and for setting up a project
issue: https://github.com/layhuman/rickshaw/issues/4
touches: docs/setup.md, docs/joining.md, README.md, docs/design.md, docs/guide.md
depends: GH-2, GH-54
schema: no
---

# GH-4: Guides for joining and for setting up a project

## Scope

Two guides are planned in `docs/design.md` ("Setting up a project", "Joining a project") but were never written.

- **Joining:** what a new teammate installs, which access and tokens they need for GitHub Projects or YouTrack, how they check that it works, and what to do first. For people and agents.
- **Setting up a project:** the steps an agent follows to bring Rickshaw into a new or existing project: inspect, ask, draft the project's rules, prove them with one small item, get approval. It includes an example `AGENTS.md`, moving open work over from an older setup, and upgrading.

### Moving an existing project

The owner wants every project on Rickshaw, so an agent must be able to follow the setup guide and migrate any project. Two real migrations showed that this order matters:

1. **Fix the check command first.** Make it fail on purpose and see that it reports the failure. In one project it had reported failed checks as passed for a week, which hid five problems.
2. **Try one small item** with Rickshaw, while everything else keeps the old workflow. Write down what the trial covers and how to undo it.
3. **Align the tracker's statuses** with Rickshaw's, and test creating, claiming and moving an issue on the real tracker.
4. **Copy the full text of every open item into the tracker.** Issues that only say "see the roadmap" lose their scope once the roadmap is history. Set the priorities, and move finished items to the right status. Compare the counts before and after.
5. **Only then remove the old workflow:** its skills and rules, and every document that describes it. Mark the old roadmap and work log as history.

The user approves each push, each merge and every change to the tracker.

Finished when:

- both guides exist and the README links to them;
- an agent that has only the setup guide sets up a throwaway project correctly, without inventing an approval rule or a risky area;
- a fresh agent that has only the setup guide migrates a real project from an older workflow, and every question it had to ask that the guide should have answered is fixed in the guide;
- the joining guide is correct for Linux or WSL, and says what is untested elsewhere.

Better after the guide for the person who steers, so that they do not repeat each other. Documentation only.

## Acceptance checks

- `docs/setup.md` and `docs/joining.md` exist, the README links to both, and every relative link in the changed documents resolves.
- Every command, setting, message and version in both guides matches `lib/`, the help text and the skills.
- `docs/setup.md` covers a new project, an existing one without a workflow, moving from an older workflow, and upgrading. It has an example `AGENTS.md`, marked as an example whose risky areas and approval rules must not be copied.
- The migration keeps the order in the scope, and says at each push, merge and change to the tracker that the user approves it.
- `docs/joining.md` covers GitHub Projects and YouTrack: tools, access, tokens, `rickshaw doctor`, and the first item. It is correct for Linux or WSL, and says what is untested on macOS and native Windows.
- Trial A: a fresh agent that has only the setup guide sets up a throwaway project. It invents no approval rule and no risky area.
- Trial B: a fresh agent that has only the setup guide migrates a real project, named by the owner. Every question that the guide should have answered is fixed in the guide.
- `docs/design.md` no longer calls the guides planned, and does not repeat them.
- `npm test` passes.

## Plan

One part, no workers: the two guides, the README and the design document must agree with each other. The lead writes them, so a fresh subagent reviews them.

1. `docs/setup.md`, for agents: before `rickshaw install` (tools, access, inspect, a check command that really fails), install and settings, `rickshaw doctor`, handing over to `rickshaw-setup` for the rules, one small item as proof, approval. Then "Moving from an older workflow", the example `AGENTS.md`, and upgrading.
2. `docs/joining.md`, for people and agents: what the owner gives, what each person installs and signs in to, the token for each tracker, checking with `rickshaw doctor`, and the first day.
3. `README.md` links to both. `docs/design.md` replaces its two planned sections with short ones that link to the guides. `docs/guide.md` links to the joining guide for a new teammate.
4. Trial A, then corrections.
5. Trial B, then corrections. It starts in a local clone. Each push, merge and change to the real tracker waits for the owner.
6. Review by a fresh subagent, checks, and the Outcome.

Decisions:

- The recipe for `AGENTS.md` stays in `rickshaw-setup`, and the table of settings in the README. The guides link to them.
- The order for a migration differs from that for a new project: the old rules stay until the open work has moved, so `rickshaw-setup` rewrites `AGENTS.md` only in the last step. Until then, one short passage says which items use Rickshaw.
- The trial item needs statuses that work, although the tracker is aligned only after it. So the settings first map Rickshaw's statuses to the names that the board has.
- No command or skill changes, so there is no new version.

## Notes

- Trial B: the project that the owner named had been migrated already. So a fresh agent repeated the migration in an isolated clone, from the commit before it. It had no access to the tracker or a remote. The owner still has to say whether this meets the acceptance check.
- Trial B is finished, in three rounds. The agent found the check command that hid failures by itself, wrote out every open item in full, and replaced the old rules on a branch. The lead recounted the old list and compared the old rules with the new ones: no rule about safety or approval was lost. Only written down, not done: every change to the tracker, the trial item, and the review by a fresh session. The lead answered as the owner, from the project's own later records where they had an answer.
- Trial A is finished, in three rounds. No risky area or approval rule was invented, and what the owner did not know stayed out of `AGENTS.md`. It could not try the tracker, the review or the first item. Its remarks are worked into the guide.
- Found on the way, not part of this item: `rickshaw install` says "commit these files on the main branch", but the guide and `rickshaw-setup` use a small branch. The README names version 0.10.
- Also for `rickshaw-setup`, not part of this item: its table of rules missed six rules at first, which came up only while the files were rewritten. It could ask for a pass line by line before a file is deleted. The guide says so now.

## Outcome

- **Changed:** `docs/setup.md` tells an agent how to bring Rickshaw into a project, move it over from an older workflow, and upgrade it. `docs/joining.md` is for a new teammate. The README, the guide and the design document link to them. For the project's rules, the setup guide hands over to `rickshaw-setup`. No command or skill changed, so there is no new version.
- **Trial A,** a new project: a fresh agent with only the setup guide wrote an `AGENTS.md` in which every risky area and approval rule came from the owner's answers, and left out what the owner did not know. The lead played the owner.
- **Trial B,** a move: a fresh agent with only the setup guide repeated a real migration in an isolated clone, because the project itself had been migrated already. It found the check command that hid failures, wrote out the open items, and replaced the old rules. The lead compared old and new rules: none about safety or approval was lost. What it had to ask and the guide should have answered is now in the guide.
- **Not tried with the guide:** changing a real tracker, the trial item, pull requests, CI, upgrading, and joining as a new person. The texts corrected after the trials were not followed by another agent. The joining guide was checked against the code, and its token commands were run in bash on WSL. macOS and native Windows are not confirmed, and the guide says so.
- **Review:** a fresh subagent that followed `rickshaw-review`, three rounds. The first found a dead end when continuing an older branch, and ways to lose items or loosen an approval. All are fixed. The third found one small point, corrected as it suggested.
- **Checks:** `npm test` passes on Linux: 200 of 200. Relative links and anchors resolve. The result on Windows is in the pull request.
- **Open for the owner before the merge:** whether trial B meets the acceptance check, although it was a replay.
- **Left, not in the tracker yet:** the message of `rickshaw install` about the main branch, the version in the README, and a pass line by line in `rickshaw-setup`; see the Notes.
