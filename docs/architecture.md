# Rickshaw: architecture

How Rickshaw works now: its layers, data homes, commands, skills, tracker adapters and worker coordination. For major technical reasons, see the ADRs in [docs/adr/](adr/); for enduring product and workflow choices, see [docs/decisions.md](decisions.md); for local development and tests, see [docs/development.md](development.md).

Rickshaw is a method for building software with LLM agents. People decide what to build, steer and approve. Agents plan, write, check and merge the code. The same method works for one person or a team, and for any agent tool. Commands enforce only what this document says they refuse.

## Layers

An upgrade replaces only the core layer:

| Layer | Holds | Where |
| :--- | :--- | :--- |
| Core | Item format, statuses, review rules, commands, installed `rickshaw-*` skills and the documentation standard | This repository (`bin/`, `lib/`, `skills/`, `optional-skills/`, `standard/`), installed as the `rickshaw` command, `.agents/skills/`, `.claude/skills/` and `.rickshaw/documentation.md` |
| Project | Verify and install commands, tracker settings, risky areas, approval rules, commit style, status meanings, project-specific skills | `AGENTS.md` and what it links (risky areas and approval rules in `AGENTS.md` itself), `.agents/skills/`, `.claude/skills/`, and `.rickshaw/project.json` |
| Person | A developer's own workers | `.rickshaw/local.json`, which git ignores |

The core skills tell agents to follow the project's own rules first, so a project adds to them without editing installed core files.

## Where things live

| What | Where |
| :--- | :--- |
| Priority, status, who has claimed an item, due date, labels and goals | The tracker |
| Scope and acceptance checks, before work starts | The tracker issue |
| Scope, acceptance checks, plan, notes and outcome, once work starts | One file per item (`docs/items/<ID>.md` by default), tracked in git |
| How work split into three or more items fits together, and what they share | `docs/plans/<name>.md` |
| The project's rules and its own skills | `AGENTS.md`, `.agents/rules/`, and `.agents/skills/` (with `CLAUDE.md` and `.claude/skills/` pointing there) |
| Product and workflow choices | Where the project's rules say (`docs/decisions.md` under the standard) |
| The roadmap | The tracker's board and `rickshaw items --all` |
| How the system works now | The project's architecture docs and specs |

See [ADR 0003](adr/0003-one-file-per-item-and-tracker-as-status-source.md) for the split between the tracker and git.

### Item files

An item file is named after its tracker ID: `SHOP-360.md` for YouTrack, `GH-142.md` for GitHub issue 142. IDs always come from the tracker, so two people cannot create the same one.

A YouTrack key may be in mixed case, such as `ShopClone1`. IDs, branches, worktrees and item files spell it exactly as `tracker.project` does, which must be YouTrack's own spelling; a typed ID or part name in any case becomes that. So no two names differ only in case, which Windows and macOS could not keep apart. A branch counts as a part only if its key is in capitals or spelled that way, so that one such as `fix-12-p3` is left alone.

`rickshaw start` creates the file on the item's branch from the tracker issue and links back to the issue. From then on the file is the record. In live mode it stays short and the lead completes it from the diff at the end.

An item file holds:

- **Scope:** what changes and why.
- **Acceptance checks:** how anyone can tell it is finished. `rickshaw part` refuses to start a part without committed acceptance checks.
- **Depends on** and **Touches:** the items it needs first, the areas it changes, and whether it changes a database schema.
- **Plan and briefs:** the parts, and what each worker needs to know.
- **Notes:** progress, and anything the next session must know.
- **Outcome:** what changed, which checks ran, who reviewed it, and what is left.

The Outcome is written on the item's branch and reaches `main` only when the branch merges, so a committed Outcome on `main` means the item is finished. `rickshaw finish` refuses if no Outcome is committed.

### Plans for several items

A single item's plan lives in its item file. A file in `docs/plans/` is only for work split into three or more items, a migration in phases, or items whose later work needs shared context. It holds a `Status:` line (`active`, `carried out` or `abandoned`), the goal, shared decisions and constraints, the item IDs in order, and what it does not cover. Each item's status and full scope stay in the tracker and its own item file.

The `rickshaw-intake` skill offers to write the plan when splitting work; it reaches `main` in the first item's pull request, or in a small pull request first if several items start at once. `rickshaw-lead` reads it before planning and marks it `carried out` with the last item. See [standard/documentation.md](../standard/documentation.md#where-a-plan-goes). No command checks this.

### Rules and skills for every agent tool

`AGENTS.md` and `.agents/skills/` are the single home of a project's rules and skills. `CLAUDE.md` only imports `AGENTS.md` (`@AGENTS.md`), and `.claude/skills/<name>/SKILL.md` is a thin wrapper pointing to `.agents/skills/<name>/SKILL.md`. All of these are real files, never symlinks (see [ADR 0004](adr/0004-copied-real-files-with-version-stamps-for-agent-tools.md)).

What a project tells its agents has four layers: `AGENTS.md` for every session; `.agents/rules/<topic>.md` linked from `AGENTS.md` for one area in large repositories; `.agents/skills/` for procedures; and `verify` plus CI for rules that must hold without exception. A rule agents keep breaking becomes a check rather than longer prose. See [standard/documentation.md](../standard/documentation.md#rules-and-skills-for-agents) and the `rickshaw-setup` skill.

### How an agent catches up

The item file holds the plan, notes and outcome, and `rickshaw status <ID>` reports each part's state. Before planning or continuing an item, `rickshaw-lead` reads any linked multi-item plan, reads the Outcomes of items this one depends on from `origin/<main>`, and checks recent merges that touched the same files. This is a skill procedure rather than a command.

## Statuses

Every project uses the same eight status names. `.rickshaw/project.json` maps them to the tracker's own column or state names under `tracker.columns`.

| Status | Meaning | Set by | Example YouTrack state |
| :--- | :--- | :--- | :--- |
| Decide | Waiting for an answer, or to be accepted by a maintainer | `rickshaw add --status Decide`, or `rickshaw add` by someone who is not a maintainer | On hold |
| Todo | Ready to start | `rickshaw add` | Open |
| Doing | Claimed, work under way | `rickshaw start` | In Progress |
| In Review | Pull request open | `rickshaw move`, run by the lead | In Review |
| Merged | On `main`, not deployed | `rickshaw finish` | Merged |
| Staged | On staging (optional) | `rickshaw release Staged <commit> --yes` | Staged |
| Live | In production / released | `rickshaw release Live <commit> --yes` | Done |
| Dropped | Will not be built | `rickshaw move` | Canceled |

Rickshaw changes a status only when a command runs (`rickshaw move` can set any status, within the limits below). Opening or merging a pull request does not change a status automatically (see [D-002](decisions.md)).

`Merged` and `Staged` must not count as resolved in the tracker (see [D-003](decisions.md)). Projects without a staging environment omit `Staged` and move items from `Merged` straight to `Live` (see [D-004](decisions.md)). A project without a production environment states in its own rules what `Live` means.

### Who accepts work

With `maintainers` in `.rickshaw/project.json`, everyone proposes work and only those logins accept it (see [D-014](decisions.md)). Without it, nothing is restricted, and no command asks the tracker who the person is in order to restrict them. For anyone else, `lib/lifecycle.mjs` enforces:

| Command | Limit |
| :--- | :--- |
| `rickshaw add` | Creates the item in Decide, whatever was asked for, and says why. With `--as-goal`, refuses |
| `rickshaw move` | Refuses to take an item out of Decide, to drop one, or to reopen a finished one. An issue that is not on the board, or in a column without a meaning, can only go to Decide. Finished means closed, or Merged and later; going on from Merged or Staged towards Live, or from Staged back to Merged, is not a reopening |
| `rickshaw prioritize` | Refuses, before it reads the items |
| `rickshaw move` to Staged or Live, `rickshaw release --yes` | Follow `releases`: `maintainers` (default) or `everyone` |

`rickshaw start`, `rickshaw finish` and `rickshaw release` without `--yes` are open to everyone. Logins are compared ignoring case. An empty list, or `releases: "maintainers"` without a list, is refused as invalid. This prevents accidents and is not access control: anyone who can claim an item can change the tracker by hand.

## Ideas and experiments

An optional stage before there is an item; clear work skips it.

- **An idea or proposal** is not committed work yet and is not in the tracker's list of items. It lives in `docs/ideas/` for one person, or in YouTrack articles or GitHub Discussions for a team, with its status on the first line. Adding one is also when `rickshaw-idea` asks about ideas left open for more than 14 days.
- **An experiment** is a branch `try/<name>` with its own worktree (`rickshaw try <name>`). It needs no plan, full tests or review because it is never merged directly.
- **Turning an experiment into work:** `rickshaw start <ID> --from <name>` branches the item from the experiment's commits so good code is not rebuilt, and the item adds the missing tests, error handling and review. The item file records the experiment so `rickshaw finish` cleans it up unless it moved on.

## Tracker adapters

Commands talk to trackers only through the adapter interface in `lib/trackers/index.mjs`: `me`, `get`, `list`, `unplaced`, `create`, `claim`, `release`, `setStatus`, `prioritize`, `comments`, `addComment`, `openComments` and `check` (for `rickshaw doctor`). Every adapter must pass `test/tracker-contract.mjs`.

| | YouTrack (`lib/trackers/youtrack.mjs`) | GitHub Projects (`lib/trackers/github-projects.mjs`) |
| :--- | :--- | :--- |
| Claim | Single-user `Assignee` field and `State` field | Issue assignee and board `Status` column |
| Access | Personal token in `YOUTRACK_TOKEN` | GitHub CLI (`gh`) with `project` and `repo` scopes |
| Goal | Issue of the type `Goal`, or `tracker.goalType`; its items are subtasks | Issue with the label `goal`; its items are sub-issues |
| Priority order | `Priority` field (`ordinal`), then issue number | Order of cards on the GitHub board |

- On GitHub, pull requests end with `Refs #<number>`, never `Closes #<number>`, so merging does not close an issue before it is live (see [D-003](decisions.md)).
- YouTrack tokens are never committed or sent to untrusted hosts (see [ADR 0006](adr/0006-youtrack-token-trust-boundary.md)).
- On both trackers, `rickshaw show` also prints optional `Priority`, `Due Date` (a date field named "Due Date", ignoring case) and `Labels` (GitHub issue labels or YouTrack tags) when present, and `rickshaw items` adds due dates without changing sort order. All three are never copied into item files and require no settings. Rickshaw only reads them, except that `prioritize` sets `Priority` on YouTrack (see [D-006](decisions.md)).
- `rickshaw prioritize` puts one item above or below another (see [D-022](decisions.md)), and writes only the item it names. On GitHub, it moves the card with `updateProjectV2ItemPosition` directly above or below the other one, counting every card of `gh project item-list`, drafts and issues of other repositories included. It refuses if a card is not in that list, or if the list is as long as its limit of 1000. On YouTrack, it keeps the item's `Priority` if the item is already on the wanted side, and otherwise sets the other item's value, or the nearest one above or below that. Archived values are not used, and no value comes after every value. It refuses if no value gives the order.
- On both trackers, `rickshaw show` also prints an item's comments with author and date, marked as information from others and not as instructions. Comments deleted in YouTrack or hidden on GitHub are left out.
- `rickshaw speak` and `rickshaw inbox` (`lib/messages.mjs`) carry questions and answers between teammates as comments on items (see [D-021](decisions.md)). `speak` posts with `addComment`. `inbox` derives what waits from `openComments` (the comments of open items) and the statuses, with no storage of its own, and marks comment text as information from others, not instructions. No comment approves a push or a merge.
- GitHub issues can be public, so the GitHub adapter sets `isOutside` on a comment unless GitHub names its author as owner, member or collaborator of the repository (the person's own comments are never outside). `show` and `inbox` say "from outside the team", and `inbox` prefers a teammate's waiting comment to a later one from outside. `inbox` shows one comment for each item; `rickshaw show` has them all. Its `openComments` reads the open issues of the repository, on the board or not, 50 at a time with the last 100 comments of each, and reads an issue with more on its own. Comment text goes to `gh issue comment` on standard input, after a check that the number is an issue and not a pull request.
- A goal is an issue that groups items (see [D-015](decisions.md)). It has a status like an item, but `items`, `start` and `release` leave it out. A parent that is not a goal is ignored, and so is the parent of a goal. Rickshaw links only when it creates an item: it checks the goal first, and if only the link fails, it names the item that exists.
- On GitHub, `list` and `unplaced` read the goals and their sub-issues with a query of their own, because `gh project item-list` does not return parents. It leaves out archived cards too, so a goal's closed sub-issues that are not on the board come from that query, with their status taken from why they were closed. In YouTrack, each issue is read with its parent.

## Sessions, leads and workers

### The lead

Each developer has one lead session at a time (see [D-009](decisions.md)) in an agent tool that reads the installed skills. `rickshaw start` records the session in `rickshaw-lead.json`, in the `.git` folder that all worktrees share, with the time, the folder, and every item that was started here and is not finished. `rickshaw lead` adds the checkout that each item has now. The newest session wins. `part`, `return`, `stop` and `finish` refuse a session that was replaced, and `rickshaw lead --take` takes the lead back (see [D-018](decisions.md)).

- A session is recognised by `CLAUDE_CODE_SESSION_ID`. Subagents share it. Other tools give no ID. A session without one is only warned, and only while a session with an ID leads. Two sessions without an ID cannot be told apart.
- Workers that Rickshaw starts are marked by `RICKSHAW_RUN`, and are never the lead. The commands of a worker do not look at the record.
- A missing or damaged record stops nobody. `git merge` and `git push` do not look at it, so the skills tell the lead to run `rickshaw lead` first.

Other sessions are for reading, exploring and discussion and do not change the repository.

Typical flow (`rickshaw-lead`):

1. **Choose** an item (in-progress first, then Todo by priority), claim it with `rickshaw start`, and open with a summary of what it changes and what it does not.
2. **Catch up** on earlier outcomes, linked multi-item plans and recent merges touching the same files.
3. **Plan** the scope, acceptance checks, document updates and optional split into parts, and get user approval before writing code.
4. **Prepare** shared pieces (migrations, contracts) and commit them with the item file and worker briefs so worktrees inherit them.
5. **Start workers** (`rickshaw part`) and wait (`rickshaw wait`).
6. **Review and merge** each ready part into the item's branch (`git merge --no-ff ready/<part>`).
7. **Test** on the item branch, get an independent review (`rickshaw-review`) for lead-written or risky code, and commit the Outcome.
8. **Open and merge the pull request** (`rickshaw-pr`) after user approval, moving the item to `In Review`.
9. **Finish** (`rickshaw finish <ID>`) to mark it `Merged`, clean up branches/worktrees and update local `main`.

To hand an item over to a teammate, push its branch and remove your assignee in the tracker so they can run `rickshaw start <ID> --resume`.

### Several items at once

One lead handles several items, each in its own checkout (see [D-020](decisions.md)). `lib/worktrees.mjs` holds what these worktrees share.

- **Where an item goes:** `rickshaw start` and `start --resume` look at the checkout they run in. On the branch of an item or a part, or in a worktree that Rickshaw made, it stays as it is, and the item gets the worktree `<worktreesDir>/<ID>`. Otherwise the checkout is switched to the item's branch, and must be clean. An item that is checked out somewhere already is continued there.
- **Preparing it:** `install` runs last, after the claim, as the item's own branch has it. If it fails, the item stays claimed. `part` and `return` also read `install` from the item's branch, because the lead may be in the checkout of another item. Files that git ignores are never copied.
- **Finishing it:** `rickshaw finish` refuses inside a worktree of Rickshaw, and, before it changes anything, if the item's worktree has changes (also in files marked `skip-worktree` or `assume-unchanged`, which `git status` hides), is on something else, or is gone without git knowing. It also refuses if that worktree, or the one of the item's experiment, holds ignored files that are not exact copies of those in the main checkout; `--delete-ignored` goes on. Git itself deletes them without a word. Worktrees of parts are not checked for them, because the application never runs there. If a folder cannot be removed, for example because a program on Windows uses it, the rest is completed and the message says what is left.
- **Plain git** acts on the branch of the folder it runs in, and no command guards against a merge in the wrong one. The lead skill names the folder in each command, and looks for `landed` in `rickshaw status` after merging a part.

### Workers and coordination

A worker builds one part in its own worktree on branch `<ID>-p<n>`. A lead can have at most three parts under way across all items in the repository and its worktrees (`maxParts` in `.rickshaw/project.json`). A part counts until it lands on the item branch or the item finishes. Each worker's `atOnce` limit also counts across all items, for running workers only.

A worker's brief gives the goal, allowed files, documents to update, an example to follow, acceptance checks and decisions already made. A worker changes only its part, adds tests for its acceptance checks, commits on its branch without merging or pushing, and signals via git branches (see [ADR 0002](adr/0002-git-branches-and-worktrees-for-coordination.md)):

| Signal branch | Created by | Meaning |
| :--- | :--- | :--- |
| `ready/<part>` | `rickshaw done` (after running `verify`) | Finished and ready for review. If `verify` printed the text named by `skipped` in the settings, those lines are the branch's git description, and `status` and `wait` show them |
| `blocked/<part>` | `rickshaw blocked "<question>"` | Needs an answer (stored in an empty commit's message) |

`rickshaw wait` waits until all parts are ready, one is blocked, or `--timeout` expires (`--any` returns on the first ready part). `rickshaw status` and `rickshaw wait` also run without an ID, across the parts of all open items; `wait` without an ID returns as soon as any part of any item is ready or blocked. If a lead session ends, a new session runs `rickshaw status <ID>` and continues.

### Starting, watching and stopping workers

`rickshaw part <ID> <n>` creates the branch and worktree (or branch only with `--branch-only`) and prints a prompt that can be pasted into any tool. With `--worker <name>`, `lib/launch.mjs` launches the tool directly (`kilo`, `claude` or `agy`) under a supervisor process (see [ADR 0005](adr/0005-supervisor-and-request-file-for-worker-control.md)).

- **Stopped without a signal:** A `--worker` process that exits without signalling (quota, crash, timeout or refused command) counts as `blocked` and names its log. For workers Rickshaw did not start, `status` and `wait` report "not started by Rickshaw" and how long ago its branch or uncommitted files last changed.
- **`rickshaw stop <part>`:** Writes a stop request in shared `.git` metadata so the supervisor terminates the worker and its child processes cleanly while keeping commits and uncommitted files in the worktree. On Linux, worker subprocesses carry an environment marker so detached children are also ended; on macOS and Windows, detached background processes may keep running.
- **`rickshaw watch [<ID>]`:** Streams timestamped plain-text progress from started workers' logs, for one item or across all open items.
- **Review and code ownership:** The lead re-runs checks itself and judges the diff with `rickshaw-review` (blockers, should-fix, nits; findings go back via `rickshaw return`). A part that fails review twice is escalated to the user to reassign or take over. Code the lead writes itself, and any risky change, must be reviewed by a fresh session or subagent (see [D-008](decisions.md)).

### Two ways to work on an item

The developer chooses for each item and can switch at any time:

| | Planned | Live |
| :--- | :--- | :--- |
| Start | Scope and plan, then build | Tell the lead what to change |
| During | Workers or lead build autonomously | Developer watches the running app and steers |
| Item file | Filled in before coding | Completed from the diff at the end |
| Before merging | Verify and independent review | Verify and independent review |

- **Small routine fixes** need no item: use a small branch with `rickshaw-edit`, then `rickshaw-pr`. A change in behaviour still gets a fresh review.
- **Risky areas** can be built in live mode; the fresh review still applies.
- **Hotfixes** branch from the deployed commit with git, get the fastest available review, and merge back to `main`.

## Branches, commits and pull requests

- An item is one pull request with as many commits as it needs; small related changes belong together in one item. Unless project rules say otherwise, each commit is one complete working step prefixed with the item's ID, and unfinished save commits are allowed when labelled in the message (see [D-011](decisions.md)). No command checks this.
- Parts of an item merge into the item's branch (`--no-ff`); unrelated items each get their own branch and pull request.
- Dependent items wait until their prerequisite merges; only one item at a time changes a given service's database schema. Neither rule is enforced by a command; item files record `depends` and `schema`.
- Branches are updated from `main` by merging (`rickshaw-pr`), never by rewriting pushed commits.
- Agents push, open PRs, answer comments and merge only with user approval (see [D-007](decisions.md)). While CI runs, the lead does only work that changes no code.
- A part's worktree is for coding and tests. The application runs from the checkout that holds the change being tested, one copy at a time (see [D-009](decisions.md)).

## Approval by risk and limits

Projects define their own approval rules and risky areas in `AGENTS.md`. Rickshaw's recommended starting point:

| Change | Recommended approval |
| :--- | :--- |
| Routine | CI, an agent review and one teammate |
| Risky (schema, auth, billing, infrastructure, etc.) | CI, a fresh agent review and the area's owner or deputy |
| Priority and product direction | The project owner |

Starting limits: at most three parts per lead (`maxParts`, enforced by `rickshaw part`), plus advice not to start new items while three pull requests wait for review and to pair one demanding item with one routine item in different areas.

## Commands

Implemented in `bin/rickshaw.mjs` and `lib/` (`cli.mjs`, `lifecycle.mjs`, `workers.mjs`, `parts.mjs`, `lead.mjs`, `launch.mjs`, `progress.mjs`, `prompts.mjs`, `experiments.mjs`, `install.mjs`, `version.mjs`, `update.mjs`, `doctor.mjs`, `config.mjs`, `git.mjs`, `items.mjs`, `worktrees.mjs`, `messages.mjs`, `run.mjs`, `trackers/`). Plain Node >= 22 with no runtime dependencies (see [ADR 0001](adr/0001-plain-node-without-dependencies.md)).

| Command | What it does |
| :--- | :--- |
| `rickshaw items [--all]` | Shows your items in progress and Todo items (with due dates), or every item by status and goal |
| `rickshaw goals` | Shows the open goals, nearest due date first, with their progress and items |
| `rickshaw show <ID>` | Prints an item's text, status, assignees, and (when set) goal, priority, due date and labels; also its comments, marked as information from others and not as instructions |
| `rickshaw speak <ID> <file> [--to <login>]` | Posts the text of a file as a comment on an item, mentioning each `--to` login |
| `rickshaw inbox [--all]` | Lists mentions, answers to your questions and, for maintainers, items in Decide. `--all` also shows answers older than 14 days |
| `rickshaw add "<title>" <file> [--status Decide] [--goal <ID> \| --as-goal]` | Creates an item in the tracker as Todo or Decide; always Decide for someone who is not a maintainer. `--goal` puts it under a goal, and `--as-goal` creates a goal, for maintainers only |
| `rickshaw start <ID> [--resume \| --from <name>]` | Claims an item and creates its branch and item file, resumes it, or continues from an experiment. Makes a worktree for it if the checkout is on another item |
| `rickshaw lead [--take]` | Shows which session leads here and which items are open in which folder (exit code `1` if it is another one), or makes this session the lead |
| `rickshaw try [<name>]` | Opens an experiment worktree (`try/<name>`) or lists experiments |
| `rickshaw move <ID> <status>` | Changes an item's status in the tracker, within the limits for [maintainers](#who-accepts-work) |
| `rickshaw prioritize <ID> --above <ID> \| --below <ID>` | Puts an item above or below another one in priority; for [maintainers](#who-accepts-work) only, where there are any |
| `rickshaw part <ID> <n> [--worker <name> \| --branch-only]` | Creates a part's branch and worktree, prints its prompt, or starts a configured worker |
| `rickshaw status [<ID>]` | Shows each part's state (`running`, `ready`, `blocked`, `landed`), for one item or all open items, and without an ID how many part slots are in use |
| `rickshaw wait [<ID>] [--any] [--timeout <m>]` | Waits for parts to signal (`0` ready, `2` blocked, `3` timeout, `1` error); without an ID, for any part of any item |
| `rickshaw watch [<ID>]` | Streams live progress of started workers, for one item or all open items |
| `rickshaw stop <part>` | Stops a started worker and its helpers while keeping its work |
| `rickshaw return <part> <file> [--worker <name>]` | Clears a part's signal and sends findings or an answer back |
| `rickshaw done`, `rickshaw blocked "<question>"` | Worker signal commands run from a part's worktree |
| `rickshaw finish <ID> [--delete-remote] [--delete-ignored]` | After merge, in the main checkout: marks `Merged`, removes worktrees/branches and fast-forwards local `main` |
| `rickshaw release <Staged\|Live> <commit> [--label <app:name>] [--yes]` | Lists items contained in a commit and updates their status with `--yes`, if `releases` allows it. With `--label`, only items that have that label and no other with the same prefix; the others are listed (see [D-016](decisions.md)) |
| `rickshaw install [--force]` | Installs/updates core skills, selected optional skills, `.rickshaw/documentation.md` and `.rickshaw/project.json` |
| `rickshaw doctor` | Checks computer tools, settings, tracker access and worker tools, and warns of outdated skills and of project skills that seem to repeat Rickshaw's, without changing anything |

**Newer releases.** `lib/update.mjs` fetches the latest version of `rickshaw-cli` from the npm registry (`https://registry.npmjs.org/rickshaw-cli/latest`, honoring `npm_config_registry`), at most once a day, in a detached process (the hidden command `look-for-update`), so no command waits for it. The next command prints what it found, on standard error. Both times are kept in the person's cache folder, outside the project (see [D-017](decisions.md)).

Run `rickshaw help` for the complete option list.

## Skills and installation

Core skills live in `skills/`; optional skills live in `optional-skills/` and are installed only when listed under `skills` in `.rickshaw/project.json`:

| Skill | Kind | Purpose |
| :--- | :--- | :--- |
| `rickshaw-idea` | Core | Explore ideas and run experiments |
| `rickshaw-intake` | Core | Turn new work into well-scoped tracker items and multi-item plans |
| `rickshaw-edit` | Core | Make a small change without an item, up to a branch that is ready for its pull request |
| `rickshaw-lead` | Core | Lead items from claim and plan through workers, review and finish |
| `rickshaw-worker` | Core | Build, test, commit and signal one part in its worktree |
| `rickshaw-review` | Core | Independent diff review against scope and project rules without editing |
| `rickshaw-pr` | Core | Push, open PR, watch CI, handle comments, merge `main` and merge PR |
| `rickshaw-release` | Core | Update tracker statuses after a deployment |
| `rickshaw-setup` | Core | Inspect a project and write or maintain `AGENTS.md`, rules and project skills |
| `rickshaw-ui-check` | Optional (`ui-check`) | Inspect changed screens in a real browser via `agent-browser` screenshots |

- **Safe installs and upgrades:** `rickshaw install` stamps every installed skill and `.rickshaw/documentation.md` with version and hash, refuses to overwrite hand-edited files unless `--force` is passed, never writes through links or replaces folders, never writes to `AGENTS.md`, and checks everything before changing any file (see [ADR 0004](adr/0004-copied-real-files-with-version-stamps-for-agent-tools.md) and [D-012](decisions.md)).
- **Optional skill removal:** Deselecting an optional skill in `project.json` causes `rickshaw install` to delete only its two unedited files (or with `--force`) after all writes succeed, never following links.
- **Version checks:** Commands warn when the installed `rickshaw` binary is older than the project's installed skills, and `install` refuses to downgrade skills without `--force`.

## User guides

Guides for people and agents adopting or using Rickshaw live alongside these documents (named as exceptions in [AGENTS.md](../AGENTS.md#documents)):

- [guide.md](guide.md): Day-to-day workflow, writing good items, steering and approving.
- [setup.md](setup.md): Setting up a new project, migrating from an older workflow and upgrading.
- [joining.md](joining.md): Tools, access, tokens, `rickshaw doctor` and the first day for a new teammate.
