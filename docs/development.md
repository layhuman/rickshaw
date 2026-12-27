# Development

Local setup, running and debugging tests, Windows testing, and extending Rickshaw. For repository rules and approval requirements, see [AGENTS.md](../AGENTS.md). For how Rickshaw works, see [architecture.md](architecture.md).

## Prerequisites

- **Node.js 22 or newer** (`package.json` requires `>=22`; no `npm install` step is needed because Rickshaw has zero runtime dependencies).
- **git 2.27 or newer** with `user.name` and `user.email` configured.
- **GitHub CLI (`gh`) 2.31 or newer**, signed in with `project` and `repo` scopes (`gh auth refresh -s project`) if interacting with this repository's GitHub Projects tracker.

## Working with the two copies

This repository builds Rickshaw and also uses Rickshaw to manage its own items:

- **Installed copy (`rickshaw`, `.agents/skills/`, `.claude/skills/`):** Used for leading work on this repository. Install/update it after a release was delivered (`npm install -g git+https://github.com/deepblue-research/rickshaw.git`), and run `rickshaw install` in this repo after a release that changed skills. Never use `npm link` and never hand-edit `.agents/skills/` or `.claude/skills/`.
- **Source copy (`bin/`, `lib/`, `skills/`, `optional-skills/`, `standard/`):** What you change on your branch. To try a change manually, run `node bin/rickshaw.mjs <command>` from this checkout inside a throwaway git repository outside this repository so a half-finished change cannot affect real work.

## Running and debugging tests

Run the full test suite (all tests use in-memory stand-ins and temporary git repositories under `test/`, never a real tracker, token or worker):

```sh
npm test
```

Run a single test file while iterating:

```sh
node --test test/youtrack.test.mjs
```

Run a single test by name:

```sh
node --test --test-name-pattern="optional skills" test/config.test.mjs
```

### Testing on Windows

CI (`.github/workflows/ci.yml`) runs `npm test` on both `ubuntu-latest` and `windows-latest`.

From WSL, you can run the suite on native Windows against a clean copy of the last commit:

```sh
npm run test:windows
```

It takes a few minutes, so start it in the background while a review runs. Notice it tests the **last committed** state, not uncommitted working tree edits.

Platform notes:

- **Windows requirements:** Projects using Rickshaw on native Windows need fixed LF line endings in `.gitattributes`, short worktree paths and no symlinks.
- **Untested combinations:** macOS is not in CI and is untested. On native Windows, the full automated test suite passes, but no real worker CLI has been tried there (`agy` also accepts only exact commands on native Windows). Antigravity's CLI has been tried, while its desktop app is untried as a lead. Tests that depend on POSIX permissions or symlinks are skipped on Windows.

## Delivering a release

People install Rickshaw from `deepblue-research/rickshaw`, which holds only the packaged files, and a `.gitattributes` that keeps line endings the same on Windows. This repository is the source, and people who install Rickshaw must not learn which organization it is in. Never edit the delivery repository by hand: the next delivery replaces everything in it.

On the latest `main`, once CI has passed there and the user has approved the delivery:

```sh
npm run deliver             # shows what would change
npm run deliver -- --push   # commits it there, with a tag such as v0.20.0
```

It refuses changes that are not committed, a commit other than the latest `main`, a version that is not newer than the last one, and files that name this repository's organization. `files` in `package.json` says what is in the package, and `test/package.test.mjs` checks it.

## Extending Rickshaw

- **Adding a tracker adapter:** Implement the adapter interface documented at the top of [lib/trackers/index.mjs](../lib/trackers/index.mjs), register its settings in [lib/config.mjs](../lib/config.mjs) and `lib/trackers/index.mjs`, and verify it against the shared contract suite in [test/tracker-contract.mjs](../test/tracker-contract.mjs) using an in-memory stand-in (see `test/fake-gh.mjs` and `test/fake-youtrack.mjs`).
- **Adding a worker launcher:** Add the tool launcher and permission/command allowlist handling in [lib/launch.mjs](../lib/launch.mjs), its settings validation in [lib/config.mjs](../lib/config.mjs), its readiness check in [lib/doctor.mjs](../lib/doctor.mjs), and tests with a fake CLI stub in [test/launch.test.mjs](../test/launch.test.mjs).

## Common pitfalls

- **Editing installed skills by mistake:** Always edit `skills/rickshaw-*/SKILL.md` or `optional-skills/rickshaw-*/SKILL.md` (and `standard/documentation.md`), never `.agents/skills/`, `.claude/skills/` or `.rickshaw/documentation.md`.
- **Node version mismatch:** Some environments have an older system Node (for example Node 18) ahead of Node 22 in non-interactive shells. Check `node -v` if tests fail unexpectedly; `launch.test.mjs` and newer Node APIs require Node >= 22.
- **Forgetting the version bump:** Any change to a command, skill or `standard/documentation.md` requires a new version in `package.json` (patch for a fix, minor for new behaviour), because `rickshaw install` stamps files with the version and refuses downgrades.
- **Leaving `git` or `gh` inside a shell:** Always invoke `git` and `gh` directly via `execFileSync` / `spawn` (through `lib/run.mjs` or `lib/git.mjs`), never through a shell, so arguments are safe across Linux, macOS and Windows.
