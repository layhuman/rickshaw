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
- The oldest versions were confirmed in the sources: git 2.27.0 has `merge --autostash`, 2.26.0 does not; `gh project` is in 2.31.0 and not in 2.30.0.
- The type of the Assignee field in YouTrack (`user[1]`, `user[*]`) is from its documentation. No real project was tried.
- GH-15, GH-19 and GH-6 are led together from the worktree `../rickshaw-worktrees/lead`, because another session uses the main folder. Each has its own branch and pull request.
- The review found 10 points, all dealt with. The main ones: a refused GitHub token could count as signed in with YouTrack, one unexpected error ended everything, and other failures were called a bad sign-in. A second round found that a token with a line break was printed, by the older commands too. It is now refused without being shown.
- `finish` switches its checkout to main if the item's branch is checked out there, which fails while the main folder has main. So detach this worktree first: `git switch --detach`.

## Outcome

- **Changed:** `rickshaw doctor` checks the computer, the project's settings, the access to the tracker and the workers' tools. Each problem comes with what fixes it, and one failed check does not stop the others. It changes nothing, and exits with 0 if there are only warnings. Each tracker adapter has a new function `check()`. Version 0.8.0.
- **Also changed, for every command:** a YouTrack token with a line break before or inside it was printed in an error. White space around a token is now removed, and a token with some inside is refused without being shown. A mistake in a person's own `local.json` is no longer blamed on `project.json`. A repository that git does not trust, an answer that is not YouTrack's, and `"columns": null` get a plain message.
- **Checks:** `npm test`: 163 of 163 pass on Linux, with GH-15 and GH-19 merged in; 26 tests are new. The command was run on this repository, and by the reviewer against real wrong boards, tokens and connections on GitHub. The result on Windows is in the pull request.
- **Review:** a fresh subagent, four rounds. It found 10 points, then 3, then 1, then none. All are dealt with.
- **Not confirmed:** a real YouTrack server, a real fine-grained GitHub token, macOS, and where Kilo and Claude Code keep their sign-in on native Windows.
- **Left:** the sign-in of Antigravity cannot be seen from outside, and doctor says so.
