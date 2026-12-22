# Rickshaw

A way of working for building software with LLM agents, alone or as a team.

You talk to one **lead** session. It claims an item from your tracker, plans it with you, and hands parts to up to three **workers**, each in its own git worktree. Workers can run in other agent tools, because everything they exchange goes through git. The lead reviews and merges their work, tests it, and opens a pull request when you approve.

> **Version 0.1.** It has automated tests, but no real item has gone through it yet. It supports GitHub Projects. YouTrack comes next.

The reasons behind it are in [docs/design.md](docs/design.md).

## Set up

You need Node 22 or newer, git, and the [GitHub CLI](https://cli.github.com) signed in with access to Projects:

```sh
gh auth refresh -s project
```

Get the `rickshaw` command, from this folder:

```sh
npm link
```

Then, in your project:

```sh
rickshaw install
```

This adds two skills and a settings file, `.rickshaw/project.json`. Fill in the settings and commit everything on your main branch:

```json
{
  "verify": "pnpm verify --base {base}",
  "install": "pnpm install --frozen-lockfile",
  "mainBranch": "main",
  "tracker": {
    "type": "github-projects",
    "owner": "acme",
    "repo": "acme/shop",
    "project": 1,
    "columns": { "In Review": "Review", "Merged": "Done" }
  }
}
```

| Setting | Meaning |
| :--- | :--- |
| `verify` | The command that checks a worker's changes. `{base}` becomes the commit the part started from; a command that checks everything does not need it |
| `install` | Prepares a new worktree. Optional |
| `mainBranch` | `main` unless you say otherwise |
| `itemsDir` | Where item files go: `docs/items` unless you say otherwise |
| `worktreesDir` | Where worktrees go: a folder beside the project unless you say otherwise |
| `maxParts` | How many parts can be under way at once: 3 unless you say otherwise |
| `tracker.columns` | Your board's names for the statuses, where they differ. The statuses are Decide, Todo, Doing, In Review, Merged, Staged, Live and Dropped |

The order of the cards on the board is their priority.

## Use

Open a session in your project and say what you want:

> Lead the next item.

> Lead GH-24. I want to do it live.

The lead takes it from there, and asks when it needs a decision or your approval. For a worker in another tool, it gives you a prompt to paste.

`rickshaw help` lists the commands. You rarely need them yourself.

## Limits of this version

- Only one session at a time may lead. Nothing checks this yet.
- Statuses change when a command runs, not when a pull request is opened or merged.
- The tests are set up to run on Windows, but have not run there yet.

## Develop

```sh
npm test
```

Plain Node, no dependencies. `git` and `gh` are run without a shell. A new tracker is one file in `lib/trackers/` that passes `test/tracker-contract.mjs`.
