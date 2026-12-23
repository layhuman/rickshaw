---
id: GH-6
title: rickshaw doctor: check a computer's setup
issue: https://github.com/layhuman/rickshaw/issues/6
touches: lib/doctor.mjs (new), lib/cli.mjs, lib/launch.mjs, lib/trackers/, test/doctor.test.mjs (new), test/tracker-contract.mjs, test/trackers.test.mjs, test/youtrack.test.mjs, README.md, docs/design.md, package.json
depends: nothing
schema: no
---

# GH-6: rickshaw doctor: check a computer's setup

## Scope

When something is missing on a person's computer, they find out one failed command at a time. `rickshaw doctor` should check everything at once and say how to fix what is missing.

It checks:

- the versions of Node, git and `gh`, and that this version of Rickshaw is not older than the project's;
- that git has a name and an email;
- the project's settings;
- access to the tracker: for GitHub Projects, being signed in with the `project` permission; for YouTrack, a working token; and a column or state for each status;
- for each worker in the settings: that its tool is installed, and signed in where that can be seen without starting it.

Finished when:

- each problem comes with the command or step that fixes it;
- it changes nothing, never prints a token, and sends one only where the other commands would;
- it exits with 0 only if nothing needed is missing; a missing worker tool is a warning;
- tests cover each problem with the stand-ins, and it runs on Windows.

Touches the use of tokens, which is a risky area.

## Acceptance checks

Checks 1 to 8 each have a test with the stand-ins.

1. `rickshaw doctor` runs every check, even after one fails, and prints one line for each. Every problem and warning has the command or step that fixes it.
2. It finds: Node older than `package.json` asks for, git or `gh` missing or too old, a Rickshaw older than the project's skills, and a missing git name or email.
3. It reports missing settings, invalid settings, and running outside a repository, and still checks the computer.
4. GitHub Projects: not signed in, no `project` permission, no access to the board, and a missing column.
5. YouTrack: no token, a refused token, no access to the project, an unusable State or Assignee field, and a missing state.
6. Workers, the person's own included: a missing tool, and a missing sign-in where that can be seen, are warnings.
7. It exits with 0 if there are only warnings, and with 1 if there is a problem. A missing Staged is not a problem.
8. It changes nothing: the stand-ins see only reading calls, and no file changes. The output never has the token, and an address that is not trusted gets no request.
9. The help text, the README and the design document describe it.
10. `npm test` passes on Linux and Windows, and the command was run on this computer.

## Plan

Built by the lead, with no workers: the use of tokens is a risky area, and the rest is small. A fresh subagent reviews it.

1. Each tracker adapter gets `check()`, which only reads and returns a list of { problem or warning, fix }. The shared adapter tests cover it. It uses the adapter's existing way of sending requests, so there is no new place where a token is read or sent.
2. `lib/doctor.mjs` with the other checks and the output, and the command in `lib/cli.mjs`. Tests pass their own way of running programs, because Windows cannot start a stand-in for `gh` without a shell.
3. The help text, the README and the design document.
4. A new minor version, because this is something new.

Decisions:

- **Permission on GitHub** comes from the `X-OAuth-Scopes` header of `gh api -i user`. Some tokens do not have that header. Then doctor warns that it cannot tell. If `GH_TOKEN` is set, the fix is to change that token, because `gh auth refresh` does not affect it.
- **Oldest versions:** Node from `package.json`; git 2.27, the first with `merge --no-autostash`; `gh` 2.31, the first with `gh project`. The two numbers are to be confirmed against the release notes while building.
- **`gh` with YouTrack:** a missing `gh` or sign-in is a warning, because only `finish` uses it, after a squash merge.
- **A worker's sign-in:** doctor looks only whether the tool's own sign-in file exists, and never opens it. Where there is no reliable file, it says nothing about the sign-in.
- **Not included:** doctor repairs nothing, and it does not check whether a newer Rickshaw exists.

## Notes

- The user approved the plan on 2026-12-23.
- Version 0.8.0, on the assumption that GH-15 (0.6.2) and GH-19 (0.7.0) merge first.
- The oldest versions were confirmed in the sources: git 2.27.0 has `merge --autostash`, 2.26.0 does not; `gh project` is in 2.31.0 and not in 2.30.0.
- The type of the Assignee field in YouTrack (`user[1]`, `user[*]`) is from its documentation. No real project was tried.
- GH-15, GH-19 and GH-6 are led together from the worktree `../rickshaw-worktrees/lead`, because another session uses the main folder. Each has its own branch and pull request.
- The review found 10 points, all dealt with. The main ones: a refused GitHub token could count as signed in with YouTrack, one unexpected error ended everything, and other failures were called a bad sign-in. A second round found that a token with a line break was printed, by the older commands too. It is now refused without being shown.
- `finish` switches its checkout to main if the item's branch is checked out there, which fails while the main folder has main. So detach this worktree first: `git switch --detach`.

## Outcome

<!-- Written when the work is finished: what changed, which checks ran, who reviewed it, what is left. -->
