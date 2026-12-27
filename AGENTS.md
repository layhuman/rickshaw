# AGENTS.md: Rickshaw

Rickshaw is a way of working for building software with LLM agents: the `rickshaw` command and the `rickshaw-*` skills. This repository builds Rickshaw and also uses it. Read this file before changing anything.

## The two copies

This is the easiest thing to get wrong here.

| | Source: what you change | Installed copy: what you use |
| :--- | :--- | :--- |
| Skills | `skills/rickshaw-*/SKILL.md`, and `optional-skills/rickshaw-*/SKILL.md` for those a project has to choose | `.agents/skills/` and `.claude/skills/`. Never edit them |
| Command | `bin/`, `lib/` | `rickshaw`, installed from the delivery repository |

- Follow the installed skills and run the installed `rickshaw`, even while you change the source. A half-finished change must not affect the work, here or in other projects. Do not use `npm link`.
- To try a change, run `node bin/rickshaw.mjs` from this checkout, in a throwaway project outside this repository.

## Where things are

- `lib/cli.mjs`: the commands and the help text. `lib/lifecycle.mjs`: items. `lib/lead.mjs`: which session leads. `lib/workers.mjs`, `lib/parts.mjs`, `lib/launch.mjs`, `lib/prompts.mjs`: parts and workers. `lib/experiments.mjs`: experiments. `lib/install.mjs`, `lib/version.mjs`, `lib/update.mjs`: installing, versions and the notice about a newer one.
- `lib/trackers/`: one adapter for each tracker. Each must pass `test/tracker-contract.mjs`.
- `skills/`, `optional-skills/`, `standard/`: core skills, optional skills, and the documentation standard installed into projects.
- `tools/deliver.mjs`: copies the packaged files of a release to `deepblue-research/rickshaw`, where people install from. This repository stays the source.
- `README.md`: for people who use Rickshaw.

## Documents

This project follows the [documentation standard](.rickshaw/documentation.md).

- Living documents: [docs/architecture.md](docs/architecture.md), [docs/development.md](docs/development.md), [docs/decisions.md](docs/decisions.md).
- Records: [docs/adr/](docs/adr/), `docs/items/` (one file per item), `docs/plans/`.
- **Exception:** user-facing guides ([docs/guide.md](docs/guide.md), [docs/setup.md](docs/setup.md), [docs/joining.md](docs/joining.md)) stay in `docs/` rather than a separate folder (see [D-013](docs/decisions.md)).

## Rules for changes

1. **Plain Node, no dependencies.** It must run on Linux, macOS and native Windows. `git` and `gh` never go through a shell.
2. **Never lose work.** A command that deletes or overwrites checks first that nothing is lost, and refuses if it cannot tell.
3. **Never leave things half done.** Check everything before the first change. If a later step fails, undo the earlier ones or say exactly what was done.
4. **Errors say what to do next,** in plain words.
5. **Every change to a command or a skill gets a new version** in `package.json`: the last number for a fix, the middle one for something new.
6. **Every change in behaviour has a test** that fails without it. Tests use the stand-ins in `test/`, never a real tracker, token or worker.
7. **Nothing project-specific in skills or commands.** What belongs to one project goes in that project's own files.
8. **Update what describes it:** the help text, `README.md`, and the affected documents under `docs/` (`architecture.md`, `development.md`, `decisions.md`, `adr/`, and user guides) in the same change.

## Risky areas

Changes here need a plan that the user approved, and a review by a fresh session or subagent:

- anything that deletes branches, worktrees or files (`finish`, `part`, `start`);
- where tokens are read and sent (`lib/trackers/youtrack.mjs`, `lib/trackers/request.mjs`, `lib/config.mjs`);
- what workers are allowed to do (`lib/launch.mjs`);
- the skills' rules on approval.

## Checks

`npm test` runs everything, in about half a minute. CI also runs it on Windows. See [docs/development.md](docs/development.md) for running individual tests and debugging. If you change how paths, processes or files are handled, say that Windows is unconfirmed until the tests have passed there, in CI or on a Windows system.

A merge the user approved need not wait for CI if all tests passed on both Linux and Windows, for the exact commit being merged, and the branch contains the latest `main`. From WSL, `npm run test:windows` runs them on Windows, on a clean copy of the last commit; it takes a few minutes, so start it in the background while the review runs. Otherwise, wait until CI has passed.

If CI fails after a merge, fix that before any other work. A release always waits for CI on `main`.

## Commits and approval

- Commit locally without asking, once the checks pass. Never on `main`: work on an item's branch, or on a small branch for a direct change.
- Never push, open a pull request or merge without the user's approval.
- Messages say what changed and why. No lines that credit an AI, such as `Co-Authored-By` or "Generated with", even if your tools ask for them.
- Never commit tokens, `.env` files, or details of the private projects that use Rickshaw.
- Nothing that is packaged may name the organization of this repository. A test checks this.

## What the statuses mean here

- **Merged:** on `main`.
- **Live:** delivered to `deepblue-research/rickshaw`. Once CI has passed on `main`, ask the user, then run `npm run deliver -- --push`; see [docs/development.md](docs/development.md). Install it from there, check that `rickshaw --version` shows the new version, and use the `rickshaw-release` skill.
- **Staged** is not used, and the board has no column for it.

After a release that changed the skills, run `rickshaw install` here too and commit the result.
