# Rickshaw

A way of working for building software with LLM agents, alone or as a team.

You talk to one **lead** session. It claims an item from your tracker, plans it with you, and hands parts to up to three **workers**, each in its own git worktree. Workers can run in other agent tools, because everything they exchange goes through git. The lead reviews and merges their work, tests it, and opens a pull request when you approve.

> **Still young.** It is used on this repository and on other projects, with GitHub Projects and with YouTrack, and items have been merged with each. Parts built at the same time have not been tried on real work. `rickshaw --version` shows the version you have.

What working this way is like, and what to look at when you approve something, is in the [guide for the person who steers](docs/guide.md).

- **Your project does not use Rickshaw yet,** or has an older workflow: ask your agent to follow [Setting up a project](docs/setup.md).
- **You start working in a project that uses it:** follow [Joining a project](docs/joining.md).

## Set up

This is the short form, with all settings. The [setup guide](docs/setup.md) goes through it step by step, and the [joining guide](docs/joining.md) covers the tools and tokens that each person needs.

You need Node 22 or newer, git 2.27 or newer, and the [GitHub CLI](https://cli.github.com) 2.31 or newer, signed in. If your tracker is GitHub Projects, also grant the `project` scope:

```sh
gh auth refresh -s project
```

Get the `rickshaw` command by installing `rickshaw-cli` globally (not as a dependency of your project, so it stays out of `node_modules`). Run the same line again to update:

```sh
npm install -g rickshaw-cli
```

When a newer version is out, a command says so, at most once a day, and `rickshaw doctor` says it too. Nothing is updated by itself. To find out, it asks the npm registry for the latest version of `rickshaw-cli`, in the background. It sends no tokens and nothing about you or your project, and says nothing if it fails. It is off in CI and for workers that Rickshaw starts. To turn it off yourself, set `RICKSHAW_NO_UPDATE_CHECK=1`.

Then, in your project:

```sh
rickshaw install
```

This adds the skills, a documentation standard and a settings file, `.rickshaw/project.json`. Fill in the settings, commit everything on a small branch, and merge it into your main branch:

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
| `skipped` | A text that `verify` prints for a check it skipped, such as `SKIPPED`. A worker's part with such a line is still accepted, and the lead sees the line and runs that check. Upper and lower case count. Optional |
| `install` | Prepares a new worktree, of a part, an experiment or a further item. For items and parts, it counts as it is committed on the item's branch. Optional |
| `mainBranch` | `main` unless you say otherwise |
| `itemsDir` | Where item files go: `docs/items` unless you say otherwise |
| `worktreesDir` | Where worktrees go: a folder beside the project unless you say otherwise |
| `maxParts` | How many parts can be under way at once, in all items together: 3 unless you say otherwise |
| `workers` | Workers the lead can start itself; see below. Optional |
| `skills` | Optional skills to install, such as `["ui-check"]`; see [below](#optional-skills). None unless you say otherwise |
| `maintainers` | Who accepts work, as logins in the tracker, such as `["ann"]`; see [below](#maintainers). Everyone unless you say otherwise |
| `releases` | Who records releases once there are maintainers: `maintainers`, or `everyone`. `maintainers` unless you say otherwise |
| `tracker.goalType` | For YouTrack only: the type that marks a [goal](#goals), such as `Epic`. `Goal` unless you say otherwise |
| `tracker.columns` | Your board's names for the statuses, where they differ. The statuses are Decide, Todo, Doing, In Review, Merged, Staged, Live and Dropped |

**Staged is optional.** It is for projects with a test environment. Without one, leave the column or state out: nothing else needs to be set, and items go from Merged straight to Live. `rickshaw release Live <commit>` shows which ones, and changes them with `--yes`.

**Several apps in one repository.** If they are deployed separately, give each item a label (a tag on YouTrack) for every app it changes, such as `app:web` or `app:api`. Then `rickshaw release Live <commit> --label app:web` changes only the items of that app. The beginning, up to the colon, is yours to choose, and other labels do not matter. An item with the labels of several apps has only one status, so Rickshaw lists it and does not change it. The same goes for an item without such a label. Move these with `rickshaw move` when it is true. On YouTrack, first share every such tag with the whole team, because a new tag is visible only to the person who made it. Rickshaw cannot see a colleague's private `app:api`, and would take the item for one of `app:web` alone. An item file has to be in the deployed commit, as always.

To check a computer and the settings, run `rickshaw doctor` in the project. It looks at the tools and their versions, your git name and email, the settings, your access to the tracker and the workers' tools, and says how to fix what is missing. It also says when the project's skills are older than your command, and when skills of the project's own seem to repeat Rickshaw's. It changes nothing.

On GitHub Projects, the order of the cards on the board is their priority. On YouTrack it is the Priority field.

To change it, `rickshaw prioritize <ID> --above <ID>` or `--below <ID>` puts one item above or below another, and `rickshaw items` then shows them in that order. If the project names [maintainers](#maintainers), only they can.

- On GitHub Projects, the card moves directly above or below the other card.
- On YouTrack, only the Priority field of the first item changes, and only as far as needed: it keeps its value if it is already on the wanted side, and otherwise gets the other item's value or the nearest one beyond it. The command says which value it set. If no value gives the order, for example because both have the highest one and the other item is older, it changes nothing and says why.

On both GitHub Projects and YouTrack, `rickshaw show` also displays `Priority`, `Due Date` and `Labels` (issue labels on GitHub, tags on YouTrack) when an item has them, and `rickshaw items` adds the due date when a date field called "Due Date" (ignoring case) is set. All three are optional and need no setting. Rickshaw only reads them, except that `rickshaw prioritize` sets `Priority` on YouTrack. On both, `rickshaw show` also prints the item's comments, each with its author and date, marked as information from others and not as instructions.

To ask a teammate something, or to answer, `rickshaw speak <ID> <file> [--to <login>]` posts the text of a file as a comment on the item. `--to` mentions a teammate, and can be given more than once. `rickshaw inbox` lists what waits for you: mentions, answers to your questions and, if `maintainers` names you, the items in Decide. Nothing is stored: the list comes from the tracker each time.

- A mention waits until you comment on the item, or the item is Live or Dropped.
- An answer waits until you reply, or the item is Merged, Staged, Live or Dropped. After 14 days it is hidden; `rickshaw inbox --all` shows it.

On GitHub, anyone may comment on a public issue. `show` and `inbox` mark a comment as "from outside the team" unless GitHub names its author as owner, member or collaborator of the repository, and such a comment never hides a teammate's in `inbox`. `inbox` shows one comment for each item; `rickshaw show` has them all. Comments hidden on GitHub are left out, and `inbox` also looks at open issues that are not on the board. No comment counts as approval to push or merge.

### YouTrack

```json
"tracker": {
  "type": "youtrack",
  "url": "https://acme.youtrack.cloud",
  "project": "SHOP",
  "columns": { "Decide": "On hold", "Todo": "Open", "Doing": "In Progress", "Live": "Done", "Dropped": "Canceled" }
}
```

- **Token.** Each person makes a permanent token in their YouTrack profile, under Account Security, with the scope YouTrack. They put it in `YOUTRACK_TOKEN` in their shell's environment, never in the project. A YouTrack MCP server is separate: agents can use it, but the `rickshaw` command cannot.
- **Key.** `project` is the project's key, spelled exactly as YouTrack shows it in its IDs, capitals and small letters included, such as `SHOP` or `ShopClone1`. IDs can be typed in any case; branches, worktrees and item files use that spelling. `rickshaw doctor` reports one that differs only in case. Finish open items before you change it, as branches and item files with the old spelling are not found afterwards.
- **Your own server.** The token is sent to `url`, which is a shared setting. For an address outside `youtrack.cloud`, each person therefore also sets `YOUTRACK_URL` to the same address.
- **States.** The names in `columns` are those of the State field. Only the states for Live and Dropped may count as resolved. Every agile board needs a column for each state, or it does not show those cards.
- **Priority** is the Priority field, then the issue number. The order of cards on a board is not used.
- **Assignee** must be a field for one person. State must be a plain list, not run by a workflow.

### Goals

A goal groups items under the outcome they serve. It is an issue in the tracker, and its items are linked to it. Goals are optional: without them, nothing changes.

| | GitHub | YouTrack |
| :--- | :--- | :--- |
| A goal is | an issue with the label `goal` | an issue of the type `Goal`, or the one that `tracker.goalType` names |
| Its items are | its sub-issues | its subtasks |

- `rickshaw goals` shows the open goals, nearest due date first, with their progress and items. Items that were dropped do not count.
- `rickshaw add "<outcome>" <file> --as-goal` creates a goal, and `rickshaw add "<title>" <file> --goal <ID>` an item under one. If the project names maintainers, only they create goals.
- `rickshaw items --all` groups by goal within each status, but only `rickshaw goals` shows a goal without items. `rickshaw show` names an item's goal.
- `rickshaw start` refuses a goal. A goal has a status like an item, but nothing changes it by itself: use `rickshaw move`. It is open until it is Live or Dropped.
- On GitHub, a closed sub-issue that is not on the board, for example because its card was archived, counts as Live, or as Dropped if it was closed as not planned or as a duplicate.

On GitHub, `--as-goal` creates the label if it is missing. In YouTrack, add the type to the project's Type field yourself. To move an existing item to a goal, use the tracker. A goal inside another goal counts as a goal of its own. `goalType` needs Rickshaw 0.19.0 or newer; older versions ignore it.

### Maintainers

Without this, anyone can put an item in Todo, where it can be picked up next. With it, everyone can still propose work, but only maintainers accept it:

```json
"maintainers": ["ann"],
"releases": "maintainers"
```

`releases` may be left out: `maintainers` is what applies then. Use `everyone` if anyone may record a release.

For everyone else:

- `rickshaw add` creates an item in Decide, even if Todo was asked for, and says why.
- `rickshaw move` refuses to take an item out of Decide, to drop one, or to reopen a finished one. An issue that is not on the board can only go to Decide.
- `rickshaw prioritize` refuses.
- `rickshaw release` with `--yes`, and `rickshaw move` to Staged or Live, follow `releases`. Looking at what a release contains always works.

Starting, reviewing and finishing accepted items stays open to everyone. Everybody needs Rickshaw 0.18.0 or newer, because older versions refuse these settings.

This prevents accidents. It is not access control: Rickshaw runs under each person's own account, and anyone who can claim an item can also change the tracker by hand.

### Workers the lead can start

Without this, the lead gives you a prompt to paste into the other tool. With it, the lead starts the worker in the background, through the command line of its tool:

```json
"workers": {
  "glm": { "tool": "kilo", "model": "zai-coding-plan/glm-5.3-flash", "commands": ["pnpm *"] },
  "claude": { "tool": "claude", "model": "sonnet", "commands": ["pnpm *"] }
}
```

Workers in `.rickshaw/project.json` are for the whole team. Put your own in `.rickshaw/local.json`, which git ignores, in the same form: `{ "workers": { ... } }`. A worker there replaces a shared one with the same name.

| Tool | Notes |
| :--- | :--- |
| `kilo` | Tried with real workers |
| `claude` | Tried with real workers. If the project's Claude settings ask before `git commit`, the worker cannot commit |
| `agy` (Antigravity) | Tried. It stops at the first command that is not in its `commands`; the log says so. Use it in WSL, Linux or macOS: on native Windows it accepts only exact commands |

| Setting | Meaning |
| :--- | :--- |
| `tool` | `kilo`, `claude` or `agy` |
| `model` | A model name of that tool: see `kilo models` or `agy models`, or `sonnet` and the like for Claude |
| `commands` | Commands the worker may run, besides reading, committing and signalling. A `*` can stand only at the end |
| `timeout` | Minutes before it is stopped: 60 unless you say otherwise |
| `atOnce` | How many of this worker may run at the same time, whichever items they work on: 1 unless you say otherwise |

`maxParts` and `atOnce` count the items in this folder of the project and its worktrees. A second clone counts for itself.

To see what the workers are doing, run `rickshaw watch` in a terminal. Without an ID it follows the started workers of all open items, naming each part in full, such as `GH-24-p1`; `rickshaw watch GH-24` follows one item. It shows each file they open or change, each command and what they say, until they have stopped. Stopping `watch` with Ctrl+C does not stop the workers. A Claude worker's log also names its session, which you can open with `claude --resume <session>` in the worktree once the worker has stopped.

Rickshaw cannot see a worker that it did not start, such as one you gave the prompt yourself. For its part, `rickshaw status GH-24` and `rickshaw wait GH-24` show "not started by Rickshaw" and how long ago something last changed: a commit or an uncommitted file, but not a file that git ignores. Without an ID, both commands cover the parts of all open items the same way. A long time does not prove that the worker has stopped, so look in its window.

To stop a worker, for example one that goes round in circles, run `rickshaw stop GH-24-p1`, or ask the lead. It ends the worker and what it started. Commits and uncommitted changes stay in the worktree, and the part can be sent back with better instructions. On macOS and Windows, a program whose own parent has already ended, such as a server started in the background, may keep running. A shared background service that the worker was the first to start, such as a build daemon, can be ended too.

The worker may read and edit files in its worktree. Every command that is not allowed is refused, including `git push`, and so are web access and your MCP servers. This prevents accidents; it is not a sandbox. A command such as `pnpm *` can run any script in the project.

Check that your model provider allows its plan to be used this way.

### Optional skills

Some skills suit only some projects. Name those you want in `.rickshaw/project.json`, then run `rickshaw install` and commit the result:

```json
"skills": ["ui-check"]
```

| Name | Installs | For |
| :--- | :--- | :--- |
| `ui-check` | `rickshaw-ui-check` | Projects with a web interface. The agent opens changed screens in a real browser, takes screenshots at your widths and reads them, and looks for errors, failed requests and overflow. It works with [agent-browser](https://agent-browser.dev), which each person installs. Put the address, the widths and your rules for the interface in `AGENTS.md` or a file it links |

To remove one, take its name out and run `rickshaw install` again. It deletes the skill's two files, and their folders if nothing else is in them. If one of the files was edited by hand, it changes nothing and says so; `--force` deletes them anyway. A skill that is reached through a link stays, because another project may use it.

Everyone needs at least version 0.14.0 of the command before the project uses `skills`, because older ones do not know this setting.

### What belongs to the project

Rickshaw owns the installed `rickshaw-*` skills. Do not edit them: an upgrade replaces them, and `rickshaw install` stops if they were changed by hand.

Everything about your project goes in your own files, which Rickshaw never touches: risky areas and approval rules go in `AGENTS.md` itself; checks, commit style and what each status means go there or in a file it links; settings go in `.rickshaw/project.json`; and your own skills go next to Rickshaw's, under any other name. The Rickshaw skills tell agents to follow those rules too.

You need not write all this by hand. Ask your agent to use the `rickshaw-setup` skill, after the first `rickshaw install` or whenever the rules need care. It inspects the project, asks what the code cannot show, such as risky areas and who approves, and writes or rewrites `AGENTS.md`. It drops no existing rule without your consent, and suggests which skills of your own are worth writing.

So that every agent tool sees the same, each rule and skill has one home:

| | Write it here | For Claude Code, a real file that only points there |
| :--- | :--- | :--- |
| Rules | `AGENTS.md`. In a large repository also `.agents/rules/<topic>.md`, which `AGENTS.md` links | `CLAUDE.md`, with the line `@AGENTS.md` |
| Your own skills | `.agents/skills/<name>/SKILL.md` | `.claude/skills/<name>/SKILL.md`, with the same name and description, and "Read `.agents/skills/<name>/SKILL.md` and follow it exactly." |

Do not use symlinks for this: they do not work reliably on Windows, and Claude Code needs files of its own.

### Documentation standard

`rickshaw install` also adds `.rickshaw/documentation.md`. It says which documents a project has, what goes in each and when it changes, so that every project does it the same way. An upgrade replaces it, like the skills.

It applies once your `AGENTS.md` links to it, under "Documents". `rickshaw install` prints the lines to add. Put your own documents and exceptions below that link: they come first. If the project has a standard of its own, nothing of it is touched. To move over, ask your agent to do it as a change of its own; the standard says what goes where.

### Upgrade

1. Everyone updates the command, with the `npm install` line above.
2. One person runs `rickshaw install` in the project and commits the result. The others get the skills when they pull.

Someone who has the new skills but an old command gets a warning that says how to update. If something does not work after an upgrade, `rickshaw doctor` says what is missing.

## Use

Open a session in your project and say what you want:

> Lead the next item.

> Lead GH-24. I want to do it live.

> What is waiting for me?

> Add these bugs to the tracker: ...

> Version 1.4 is live. Update the tracker.

> Change the button text to "Save", without an item.

> Review this branch.

> Check the screens I changed.

> Set up this project's rules and skills.

> Open a pull request for this branch.

> I have an idea: ... What do you think?

> Let's try whether we can read scanned PDFs.

The lead takes it from there, and asks when it needs a decision or your approval. Risky changes, and code that the lead wrote itself, are reviewed by a fresh session or subagent with the `rickshaw-review` skill. You can ask for such a review of any change; do it in a session that did not write it. For a worker in another tool, the lead gives you a prompt to paste.

A small change needs no item: the `rickshaw-edit` skill makes it on a small branch, checks it and shows it to you, and asks before it commits unless your project's rules say otherwise. If it is risky, unclear or large, it suggests an item.

`rickshaw help` lists the commands. You rarely need them yourself. The [guide](docs/guide.md) goes through a whole day, and says what to do when a worker is stuck.

### Ideas and experiments

These are optional. Clear work goes straight to the tracker.

- **Ideas and proposals** live outside the list of work items: in `docs/ideas/` when you work alone, or for a team in YouTrack articles or GitHub Discussions. Say in your project's rules which one you use.
- **Experiments** need no item. `rickshaw try pdf-reader` opens a branch `try/pdf-reader` in its own folder. Push it to share it. A teammate runs the same command to join, and `rickshaw try` lists them all.
- **Real work:** at any time, finished or not, create an item and run `rickshaw start GH-24 --from pdf-reader`. The item continues from the experiment's commits, so nothing is built twice. It then gets the tests and the review that the experiment skipped. `rickshaw finish` removes the experiment too, unless it has gone on since.

### Several items at once

One lead can work on several unrelated items. While the project's folder is on one item, `rickshaw start GH-25` leaves it alone, uncommitted changes included, and gives GH-25 a folder of its own beside the project: `shop-worktrees/GH-25`. Nothing switches branches. `rickshaw lead` shows which item is in which folder. You need no second clone and no second lead.

- **Seeing and waiting:** `rickshaw status` without an ID lists the parts of all open items and how many part slots are in use, `rickshaw watch` without an ID follows the started workers of all open items, and `rickshaw wait` without an ID returns as soon as any part of any item is ready or blocked, naming the item.
- **Trying it out:** run one copy of the application at a time, from the folder of the item you want to see. Stop it before you start it for another item.
- **Files that git ignores,** such as `.env`, are not in the new folder. Rickshaw never copies them. The lead tells you which are missing and asks first.
- **Finishing:** `rickshaw finish GH-25` runs in the project's own folder and removes the other one. It refuses if anything there would be lost. Ignored files count too, unless the project's folder has exactly the same: git would delete them without a word. Once you have saved what you need, `--delete-ignored` goes on.

### Several sessions open

The session that last ran `rickshaw start` is your lead. If another one was the lead before, the new one says so, and names the items that are still open from earlier sessions. An item leaves that list when `rickshaw finish` has run here, or when its branch is deleted here. The old session is refused when it tries to hand out or finish work. `rickshaw lead` shows which session leads and what is open. If you want to go on in the older session, tell it so: it runs `rickshaw lead --take`. Sessions that only read or discuss are not affected.

## Limits of this version

- Only one session at a time may lead. `rickshaw` refuses the commands of a lead in a session that was replaced, but only in Claude Code, which gives each session an ID. A session that it cannot recognise, such as one in another tool, is only warned, and only while a recognised one leads: two such sessions cannot be told apart. Plain git, and a second clone of the project, go past this.
- Statuses change when a command runs, not when a pull request is opened or merged.
- The tests also pass on native Windows, but no real worker has been tried there.

## Develop

```sh
npm test
```

This part is for people who change Rickshaw itself. The files named here are in its source repository, and are not installed with the command.

Rickshaw is built with Rickshaw. The rules for changing it are in `AGENTS.md`. How it works is in `docs/architecture.md`, enduring choices are in `docs/decisions.md`, and major technical decisions in `docs/adr/`. Local setup, running tests (including on Windows from WSL) and extending adapters or launchers are in `docs/development.md`. In short: use the installed command for the work and `node bin/rickshaw.mjs` to try your changes, and give every change to a skill or a command a new version.
