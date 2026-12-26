# Rickshaw: design

Created: 2026-12-22 11:50 UTC (17:20 IST)
Status: approved by the owner on 2026-12-22. Checked against version 0.10.0 on 2026-12-24.

What is marked **Planned** does not exist yet. The number after it is its item in this repository's tracker. Everything else exists: as a command, as a rule in the skills, or as advice to the people who use Rickshaw. Commands enforce only what this document says they refuse.

Rickshaw is a method for building software with LLM agents. People decide what to build, steer, and approve. Agents plan, write, check and merge the code. The same method works for one person or a team, and for any agent tool.

It has two layers:

- **The core** (this repository): the item format, the statuses, the review rules, the skills and the commands. It is the same in every project.
- **The project layer** (in each project): the verify command, the risky areas and who owns them, the tracker, and how the project is deployed.

## Principles

1. **Human attention is the scarce resource.** Agents make code cheap, so people spend their time defining work clearly and judging the result.
2. **Nobody hand-edits a shared file.** Each item has its own file, so two people rarely change the same one. Shared views come from the tracker.
3. **Each fact has one home.** Status and priority live only in the tracker. Once work starts, scope and history live only in the repository.
4. **Commands and CI enforce the rules where they can.** Teams use different agent tools, and an agent can miss a written rule.
5. **Git is the common language.** Sessions in different tools coordinate through files and branches, not through features of one tool.

## Where things live

| What | Where |
| :--- | :--- |
| Priority, status, who has claimed an item | The tracker |
| Scope and acceptance checks, before work starts | The tracker issue |
| Scope, acceptance checks, plan, notes, outcome, once work starts | One file per item, tracked in git |
| How a piece of work is divided into three or more items, and what they share | `docs/plans/<name>.md` |
| The project's rules, and its own skills | `AGENTS.md` and what it links, and `.agents/skills/` |
| Product, UX and workflow decisions | Where the project's own rules say |
| The roadmap | The tracker's board, and `rickshaw items --all`. **Planned (GH-7):** `rickshaw roadmap` prints it from the item files, for solo projects without a tracker |
| How the system works now | The project's architecture docs and specs |

### Item files

A file is named after its tracker ID: `SHOP-360.md` for YouTrack, `GH-142.md` for GitHub issue 142. IDs always come from the tracker, so two people can never create the same one.

`rickshaw start` creates the file on the item's branch, from the tracker issue. From then on the file is the record. It links to the issue. New items therefore need no pull request of their own. In live mode the file stays short, and the agent completes it at the end, from the diff.

An item file holds:

- **Scope:** what changes and why.
- **Acceptance checks:** how anyone can tell it is finished. `rickshaw part` refuses to start a part without them.
- **Depends on** and **Touches:** the items it needs first, the areas it changes, and whether it changes a database schema.
- **Plan and briefs:** the parts, and what each worker needs to know.
- **Notes:** progress, and anything the next session must know.
- **Outcome:** what changed, which checks ran, who reviewed it, and what is left.

The Outcome is written on the item's branch. It reaches `main` only when the work merges, so an Outcome on `main` means the item is finished.

### Plans for several items

The plan of one item is in its item file. A file in `docs/plans/` is only for work that needs three or more items, a migration in phases, or work whose later items need shared context. It holds the goal, the shared decisions, the IDs of the items and what is not covered, with a `Status:` line for the plan as a whole: `active`, `carried out` or `abandoned`. The status and scope of each item stay in their own places.

The intake skill offers to write it when it splits work. It reaches `main` in the first item's pull request, or before the items in a small one if several start at the same time. The lead skill reads it before planning, and marks it as carried out with the last item. The [documentation standard](../standard/documentation.md#where-a-plan-goes) says what goes in it. No command checks any of this.

### Rules and skills for every agent tool

`AGENTS.md` and `.agents/skills/` are the only home of a project's rules and skills, because most agent tools read them. Claude Code looks elsewhere, so `CLAUDE.md` only imports `AGENTS.md` (`@AGENTS.md`), and `.claude/skills/<name>/SKILL.md` is a thin wrapper that says to read `.agents/skills/<name>/SKILL.md`. `rickshaw install` does this for Rickshaw's own skills, and projects do the same for theirs. These are real files and never symlinks, which do not work reliably on Windows, and Claude Code needs files of its own. A rule or skill that exists only in Claude Code's files would be missing in every other tool.

What a project tells its agents has four layers: `AGENTS.md` for what every session needs; `.agents/rules/<topic>.md` for the rules of one area, only in large repositories; `.agents/skills/` for procedures; and `verify` and CI for what must hold without exception. `AGENTS.md` links the rules files and says when to read them, because the settings that make a tool load a file by itself differ between tools. A rule that agents keep breaking becomes a check, not a longer text. The [documentation standard](../standard/documentation.md#rules-and-skills-for-agents) states the layers, and the `rickshaw-setup` skill applies them.

### How an agent catches up

The item file holds the plan, the notes and the outcome, and `rickshaw status <ID>` shows the state of the parts. This replaces reading one long work log.

Before planning, and when continuing an item, the lead also reads the plan the item belongs to, if there is one, and the outcomes of the items this one depends on, and looks at recent merges that changed the same files. The lead skill says how. This is an instruction and not a command, because git and the item files already hold all of it.

## Statuses

Every project uses the same names. The project layer maps them to the tracker's own names.

| Status | Meaning | Set by | Example of a YouTrack state |
| :--- | :--- | :--- | :--- |
| Decide | Waiting for an answer | `rickshaw add --status Decide` | On hold |
| Todo | Ready to start | `rickshaw add` | Open |
| Doing | Claimed, work under way | `rickshaw start` | In Progress |
| In Review | Pull request open | `rickshaw move`, run by the lead | In Review |
| Merged | On `main`, not deployed | `rickshaw finish` | Merged |
| Staged | On staging | `rickshaw release Staged --yes` | Staged |
| Live | In production | `rickshaw release Live --yes` | Done |
| Dropped | Will not be built | `rickshaw move` | Canceled |

Rickshaw changes a status only when one of these commands runs. `rickshaw move` can set any of them.

Opening or merging a pull request does not change a status by itself. GitHub Actions could do that, but they would need a shared token that belongs to no team member. Agents act on behalf of the person they work for, so that this person is responsible for what is done.

`Merged` and `Staged` must not count as resolved in the tracker. A project without a staging environment leaves `Staged` out, and its items go from Merged to Live. A project without a production environment says in its project layer what Live means.

## Ideas and experiments

An optional stage before there is an item. Clear work skips it, and so can any step in it.

- **An idea or proposal** is not work yet, so it is not in the tracker's list of items. It lives in `docs/ideas/` for one person, and in YouTrack articles or GitHub Discussions for a team, where people can comment. Its first line says its status.
- **An experiment** is a branch `try/<name>` with its own worktree. It needs no plan, full tests or review, because it is never merged itself.
- **An experiment becomes real work** when an item is started from it, at any time. The item's branch continues from the experiment's commits. Building good code a second time would be waste; the checks it skipped are what is still missing, and the item adds them. The item file names the experiment, so that `finish` can clean it up.

## Tracker adapters

The commands reach the tracker only through an adapter. They ask it to create an item, claim it or give it back, set its status, read it, list the items, list the issues that are not on the board, say who is signed in, and check the access for `rickshaw doctor`. `lib/trackers/index.mjs` describes this. A new adapter needs its own settings there and in `lib/config.mjs`, and must pass the shared adapter tests.

There are two:

| | YouTrack | GitHub Projects |
| :--- | :--- | :--- |
| Claim | Assignee and state | Issue assignee and board status |
| Access for commands | Each person's own token | GitHub CLI with the `project` permission |

On GitHub, pull requests say `Refs #142`, not `Closes #142`. `Closes` would close the issue at merge, before it is live.

Tokens are never stored in a repository or shared between people. The address of a YouTrack server is a shared setting, so a changed address could collect tokens. The command sends a token only to `youtrack.cloud` or to an address that the person has set as well.

Priority is the order of the cards on a GitHub board. In YouTrack it is the Priority field, because a project there can have several boards, each with its own order.

On both trackers, `rickshaw show` also prints `Priority`, `Due Date` (a date field named "Due Date", ignoring case) and `Labels` (GitHub issue labels or YouTrack tags) when present, and `rickshaw items` adds the due date to an item's line without changing the sort order. These fields are optional, read-only, live only in the tracker (never copied into item files), and need no settings.

## Sessions

### The lead

Each developer has **one lead session** at a time, in an agent tool that reads the installed skills. Claude Code has been used; Antigravity is meant to work too, but its app is untried. The lead takes an item, or a set of items, through to the pull request. The developer talks only to the lead.

- If another session becomes the lead, the old one is no longer the lead. Nothing checks this, so it is up to the developer. **Planned (GH-17):** the current lead is recorded in the `.git` folder that all worktrees share, and a session that was replaced is told so.
- Other sessions are for reading, exploring and discussion. They do not change the repository.

### From start to finish

1. **Choose.** The lead offers the developer's in-progress items first, then the next items by priority. It skips this if the developer already named an item.
2. **Check the state.** It checks the claim, branches, parts, uncommitted work and the item's notes. The tracker is always checked before an item is picked, because a branch can be out of date.
3. **Decide whether to split.** Small and live items need no workers. For a larger item, the lead suggests the parts and who does each one, and the developer approves.
4. **Prepare.** It does the shared pieces first, such as migrations and API contracts, and commits them with the plan and the briefs to the feature branch. This comes before the worktrees are created, or they would not contain the briefs.
5. **Set up.** Once the plan is approved, it creates the worktrees.
6. **Start the workers** and wait.
7. **Review and merge** each finished part into the feature branch.
8. **Test.** It runs the application on the feature branch and shows the developer.
9. **Open the pull request** once the developer approves the push.
10. **Finish.** When all the chosen items are done, it reminds the developer to start the next ones in a new session. The developer may carry on in the same one.

To continue an item someone else started, their branch must be pushed and the claim handed over.

### Workers

A worker does one part, in its own worktree, on its own branch. A lead has **at most three**: `rickshaw part` refuses a fourth part under way, unless the project sets another `maxParts`. The limit counts all items in the project's folder and its worktrees together. A part counts until it has landed or its item is finished. A worker's `atOnce` also covers all items, but counts only workers that are running.

A brief gives the goal, the files the worker may change, an existing example to follow, the acceptance checks, and decisions already made. The worker need not be told how to check its work: `rickshaw done` runs the project's verify command.

A worker:

- does only its part, and does not change the tracker or anything outside its brief;
- adds a test for each acceptance check that can be tested;
- runs the verify command and commits, but never merges or pushes;
- signals that it is finished or blocked, then stops.

**A worker started with `--worker` that stops without a signal** counts as blocked, and the lead is told where its log is. This covers a used-up quota, a crash and a time limit. Rickshaw cannot notice this for other workers, so their part stays "running". `status` and `wait` then say that Rickshaw did not start the worker, and when its branch or an uncommitted file last changed. They do not say that it has stopped, because a worker may think for a long time without changing anything.

**A started worker can be stopped** with `rickshaw stop <part>`. The lead may do this without asking, because no work is lost, and says so afterwards. The command never ends a process by its recorded number, because that number may belong to another program by now. It leaves a request in the `.git` folder that all worktrees share. The supervisor, which started the tool, sees it and ends the tool and what it started, in the same way as at the time limit. If that fails, it tries again. If no supervisor answers, nothing is stopped, and the command says what to do. On Linux, what a worker starts carries a mark in its environment, so it is found even after its own parent has ended, unless it cleared its environment or runs as another user. That includes a shared background service that the worker was the first to start. On macOS and Windows, such a process, for example a server started in the background, may keep running.

**The developer can follow the workers** with `rickshaw watch <ID>`. Started workers have no window, so their steps go to a log as they happen, as plain lines with the time.

**Signals are branches,** so they work in every tool:

| Branch | Meaning |
| :--- | :--- |
| `ready/<part>` | The part is finished and can be reviewed |
| `blocked/<part>` | The worker has a question, written in the latest commit message |

`rickshaw done` and `rickshaw blocked "<question>"` create them. `rickshaw wait` returns when every part is ready, as soon as a worker is blocked, or when the time runs out. With `--any` it also returns at the first part that is ready. If the lead session closes, a new one runs `rickshaw status` and carries on.

**Review.** The lead reruns the checks itself and does not rely on the worker's report. The `rickshaw-review` skill holds the checklist, for the lead and for a fresh reviewer alike. A reviewer gets the item and the diff, but no explanation from the author, and edits nothing. Findings are blockers, should-fix or nits. A blocker is fixed, or the developer decides about it, before the change goes any further. Findings go back to the worker as a numbered list. If a part fails review twice, the lead tells the developer, and takes it over or gives it to a stronger model.

**Who writes the code.** When work is delegated, the lead writes no code apart from the shared pieces in step 4 and any part it takes over. Otherwise it would be reviewing its own work. Code the lead does write is reviewed by a fresh session. In live mode, the lead writes the code.

### Starting a worker

`rickshaw part` prints a prompt that can be pasted into any tool. With `--worker` it starts the worker itself, through a small launcher for each tool: Kilo, Claude Code and Antigravity.

| Lead | Worker | How it starts |
| :--- | :--- | :--- |
| Claude Code | Claude Code | The lead starts it with its own tool, or runs `rickshaw part --worker` |
| Antigravity | Antigravity | The lead starts it with Swarm (untested) |
| Antigravity | Claude Code | The lead runs `rickshaw part --worker`; tested from the command line, not in the Antigravity app |
| Claude Code | Antigravity | The lead runs `rickshaw part --worker` (tested), or a pasted prompt |
| Either | Kilo with GLM | The lead runs `rickshaw part --worker`, or a pasted prompt |

The prompt, for a worktree made by Rickshaw:

> You are the worker for part 2 of SHOP-360. Work in `<worktree>`, which is already on branch SHOP-360-p2.
> Follow .agents/skills/rickshaw-worker/SKILL.md. Your brief is "Part 2" under "Plan" in docs/items/SHOP-360.md. Do only that part.
> When it is finished and committed, run `rickshaw done`. If anything is unclear, run `rickshaw blocked "<question>"` and stop. Never merge or push.

**Kilo and GLM.** GLM runs through Kilo. Claude Code can be pointed at GLM, but Anthropic does not support non-Claude models there, so Rickshaw does not rely on it. The owner's Z.ai plan is Lite, which Z.ai recommends for one project at a time, so the settings here allow two GLM workers at once (`atOnce`), in all items together. Two ran side by side without trouble in a test on 2026-12-22. The settings here use GLM-5.3-Flash; GLM-5.4 is meant for harder parts. Z.ai's list of supported tools names only Kilo's VS Code extension; the owner accepted the risk of using its command line.

**Whose workers.** The project's settings list workers the whole team can use. Each person can add their own in a file git ignores, because people use different tools and plans.

## Two ways to work on an item

The developer chooses for each item, and can switch part-way.

| | Planned | Live |
| :--- | :--- | :--- |
| Start | Scope and plan, then build | Tell the agent what to change |
| During | The agents work alone | The developer watches the running application and steers |
| Item file | Filled in at the start | Completed at the end, from the diff |
| Before merging | Verify, and review by risk | The same |

- **Small fixes** need no item. They use a small branch and a pull request, for routine changes only. There is no command for this. The `rickshaw-pr` skill takes such a branch through its pull request.
- **Risky areas** can be changed in live mode. The required review still happens before the merge.
- **A hotfix** is about urgency, not style. It branches from the deployed version, gets the fastest available reviewer, and is then merged back to `main`. It can be planned or live. There is no command for it: `rickshaw start` begins at `main` or at an experiment, so the branch is made with git.

## Branches and pull requests

- An item is one pull request, with as many commits as it needs, and not one commit; small related changes belong together in one item. Unless a project's own rules say otherwise, each commit is one complete step that leaves the project working, with the item's ID at the start of its message. A commit that only saves unfinished work, such as before a session ends, is still allowed and says so in its message. Rules that fit only some projects, such as a separate commit for a database migration, stay in the project layer. No command checks this.
- Parts of one feature merge into its feature branch, which becomes one pull request.
- Unrelated items each branch from `main` and get their own pull request, so one problem does not hold up the rest. The lead can test them together on a temporary branch.
- An item that depends on another waits until that one has merged.
- A branch is updated from `main` when it needs it, and before its pull request opens. The `rickshaw-pr` skill says how: by merging, never by rewriting commits that were pushed.
- Agents push only when the user approves. The approval to open a pull request covers later pushes to it that fix CI, deal with review comments within the scope, or bring in `main`. A change of scope or in a risky area needs a new one, and so do answering comments in the user's name and the merge. A project or a user can ask to approve every push.
- While CI runs, the lead does only work that changes no code. It reports the result without being asked.
- In a solo project the pull request is optional.
- Only one item at a time may change a given service's database schema.

No command checks the last rule, or whether an item that another one depends on has merged. The item file names both, and the lead and the developer look.

**One running application.** Worktrees are for writing code and running checks. The application runs only in the lead's checkout. The database is reset when a branch with a migration is abandoned.

## Approval by risk

This is the recommended starting point. Each project writes its own version in its project layer. Agents follow it, and branch protection can enforce it; no command does.

| Change | What it needs |
| :--- | :--- |
| Routine | CI, an agent review and one teammate |
| Risky: schema, auth, billing, infrastructure, and whatever else the project names | CI, a review by a fresh agent session, and the area's owner or deputy |
| Priority and product direction | The project owner |

- Teammates merge routine pull requests without the project owner.
- In a solo project, one person holds every role.
- A review by the agent that wrote the change does not count for risky work.
- One person handles releases.

## Limits to start with

- At most three workers for each lead.
- Start nothing new while three pull requests are waiting for review.
- Pair one demanding item with one routine item, in different areas.

The first is a setting, `maxParts`, counted over all items. The others are advice. Change them when there is evidence.

## Commands

| Command | What it does |
| :--- | :--- |
| `rickshaw add "<title>" <file>` | Creates an item in the tracker, as Todo or with `--status Decide` |
| `rickshaw show <ID>` | Prints an item's text, status, assignees, and (when set) priority, due date and labels |
| `rickshaw start <ID>` | Checks and claims the item, and creates its branch and item file; with `--resume`, continues it |
| `rickshaw start <ID> --from <name>` | Starts the item from an experiment |
| `rickshaw try <name>` | Opens an experiment; without a name, lists them |
| `rickshaw items` | Shows your items in progress, and what is ready to start, with due dates; with `--all`, every item |
| `rickshaw part <ID> <n>` | Gives a worker a branch and a worktree, and prints its prompt; with `--worker <name>`, starts that worker |
| `rickshaw stop <part>` | Ends a worker that was started with `--worker`, and what it started. Its work stays, and the part shows as blocked |
| `rickshaw return <part> <file>` | Sends a part back with findings or an answer; also takes `--worker` |
| `rickshaw move <ID> <status>` | Changes a status in the tracker |
| `rickshaw status <ID>` | Shows which parts are ready, blocked or still running |
| `rickshaw wait <ID>` | Waits for the workers |
| `rickshaw watch <ID>` | Shows what the started workers are doing, as it happens |
| `rickshaw done`, `rickshaw blocked` | A worker's signals |
| `rickshaw finish <ID>` | After the merge: marks the item Merged, removes its branches and worktrees, and updates the local main branch; refuses if work is uncommitted or not merged |
| `rickshaw release <Staged or Live> <commit>` | Shows which items a deployment contains; changes their status with `--yes` |
| `rickshaw install` | Puts the skills, the documentation standard and a settings file into a project; also adds the optional skills that the settings name, and deletes those they no longer name |
| `rickshaw roadmap` | **Planned (GH-7).** Prints the roadmap from the item files |
| `rickshaw doctor` | Checks a person's computer, the settings and the access to the tracker, and says how to fix what is missing. Changes nothing |

`rickshaw help` lists them with all their options. They are plain Node with no dependencies and no Bash, meant for Linux, WSL, native Windows and macOS. CI runs the tests on Linux and Windows; macOS is untested, and no real worker has been tried on native Windows. A project in another language needs Node installed.

On Windows, projects also need fixed line endings in `.gitattributes`, short worktree paths and no symlinks.

## Skills

| Skill | For |
| :--- | :--- |
| `rickshaw-idea` | Exploring an idea, and experiments |
| `rickshaw-intake` | Turning new work into items |
| `rickshaw-lead` | Leading items to a merged pull request; it hands over to `rickshaw-pr` for the pull request itself |
| `rickshaw-worker` | Building one part |
| `rickshaw-review` | Reviewing a change independently: a worker's part, a risky change, or code the lead wrote itself |
| `rickshaw-release` | Updating the tracker after a deployment |
| `rickshaw-setup` | Writing and maintaining the project layer: `AGENTS.md`, scoped rules, settings and the project's own skills |
| `rickshaw-ui-check` | Optional: looking at changed screens in a real browser |
| `rickshaw-pr` | Taking a branch through its pull request, with or without an item: approval, CI failures, review comments, changes from `main` |

Skills about one project's code, such as how to commit or change its schema, belong to the project layer. The review skill is in the core because its checklist is the same everywhere. What is special to a project, such as its risky areas, it reads from the project's own rules.

**Installing the core.** Agent tools read skills from the project's own folders, so the core's files are copied into the project and stamped with their version. An upgrade replaces them, but `rickshaw install` stops first if one was edited by hand, unless it is told to overwrite them with `--force`. It also stops, even with `--force`, if a folder or a link is in the place of a file, if it may not write somewhere, or if a link makes a skill in `.claude/skills` the same file as the one in `.agents/skills`.

**Setting up the project layer.** `rickshaw-setup` is a core skill, because every project has such a layer. It asks about risky areas, approval and versions instead of guessing. When it rewrites an `AGENTS.md`, it accounts for every old rule, and drops or changes one only if the user agrees. A rule about safety or approval stays in `AGENTS.md`, even if a Rickshaw skill says something similar. Only the `rickshaw install` that creates the settings mentions it, so that upgrades do not nag.

**Optional skills.** A skill that suits only some projects lies in `optional-skills/` instead of `skills/`, and is installed only if `skills` in the settings names it. The names of the folders are the list of valid names, so there is no second list. `install` refuses an unknown name or an unknown setting before it changes anything, because a typing error would otherwise look like a skill that was taken out.

`rickshaw install` deletes an optional skill that the settings no longer name. This is the only thing it deletes, so it is careful: it checks everything before the first change, deletes only the skill's own two files, and only if their stamp proves that nobody edited them. Otherwise it stops, unless `--force` is given. It deletes last, after everything was written. What is reached through a link stays, even with `--force`, because another project may use it; the output says so. Without a settings file it deletes nothing, because then nobody can tell what the project wants, and the new settings file names the optional skills that are there. An optional skill that a later version of Rickshaw no longer has would stay in the project.

`rickshaw-ui-check` is the first. A screen counts as checked only with a screenshot that the agent took and read. Otherwise it says "not visually verified", with the reason. Addresses, widths and rules for the interface come from the project's own rules.

**Documentation standard.** `standard/documentation.md` is installed as `.rickshaw/documentation.md`, in the same way as the skills. It lies beside the settings, so that it cannot meet a standard that the project wrote itself. It applies once the project's `AGENTS.md` links to it. The project's own documents and exceptions go there and come first. Rickshaw never writes to `AGENTS.md`.

**Not published.** Rickshaw stays private for now, and the command is installed from its GitHub repository. GH-10 holds what to settle before that changes.

**Three layers.** An upgrade replaces only the first one:

| Layer | Holds | Where |
| :--- | :--- | :--- |
| Core | How items, leads, workers and releases work | The `rickshaw` command, the installed `rickshaw-*` skills and the documentation standard |
| Project | Checks, risky areas, approval rules, commit style, what the statuses mean, its own skills | `AGENTS.md` and what it links (risky areas and approval rules in `AGENTS.md` itself), and `.rickshaw/project.json` |
| Person | Their own workers | `.rickshaw/local.json`, which git ignores |

The core skills tell agents to follow the project's rules as well, so a project adds to them without editing them.

**Versions.** Skills reach the team when they pull; the command is installed on each machine. Every installed skill names its version, so the command warns when it is older than the project's skills, and refuses to replace them with older ones unless `--force` is given. A change to a skill or a command therefore needs a new version number.

## Setting up a project

[setup.md](setup.md) is the guide that an agent follows. It covers what comes before `rickshaw install`, the tracker, the first item, moving from an older workflow, and upgrading. For the project layer it hands over to the `rickshaw-setup` skill, so that the recipe for `AGENTS.md` has one home. The agent never guesses a risky area or an approval rule. If it does not know, it asks.

Two choices behind its order:

- **The check command comes first.** Workers, reviews and merges all rely on it, and one that hides failures looks like one that passes.
- **When moving from an older workflow, the old one goes last.** A trial item shows whether Rickshaw suits the project while everything else goes on as before. The open items get their full text in the tracker before the roadmap becomes history, or their scope would be lost. Finished work and old logs stay as they are.

## Joining a project

[joining.md](joining.md) is the guide for a new teammate: access, tools, tokens, `rickshaw doctor` and the first day. The project owner gives access to the repository, the tracker and staging, but no production secrets. They also set up branch protection and area owners.

## Documents

| Document | For | State |
| :--- | :--- | :--- |
| [README.md](../README.md): what Rickshaw is, settings, workers, upgrading | People | Exists |
| [guide.md](guide.md): a day in the flow, writing good items, steering, approving | People | Exists |
| [joining.md](joining.md): access, tools, tokens and the first day | People and agents | Exists |
| [setup.md](setup.md): setting up a project, with an example `AGENTS.md`, moving from an older workflow, and upgrading | Agents | Exists |
| Adding a tracker adapter or a worker's launcher | Contributors | Not written, no item yet. The comments in `lib/trackers/index.mjs` and `lib/launch.mjs` are the start |
| [documentation.md](../standard/documentation.md): the documentation standard that `rickshaw install` puts into projects | Agents and people | Exists. This repository's own documents do not follow it yet |

## Rollout

As of 2026-12-24:

| Step | State |
| :--- | :--- |
| 1. Build the core | Done, up to version 0.10.0. The rest is marked Planned above |
| 2. Try it on a first project, with GitHub Projects | Under way. Six items are merged. The old workflow has been moved out |
| 3. Use it on this repository | Since version 0.5.1. The first item was GH-2 |
| 4. Move a second project over, with YouTrack | Being set up on the owner's computer. It is the first test of YouTrack in real work |
| 5. Use it in a team | Not started |

**What the first project has shown.** Kilo with GLM and Claude Code have both written parts that were merged. Two items had two parts, but the second was added after the review of the first. Not tried yet: an item that is split in the plan, and parts built at the same time.

**YouTrack.** Reading a real project works. Creating, claiming and releasing an item, and every status, were tried on a real one on 2026-12-23, with one test issue. All of it worked (GH-8). Refusing an item that someone else holds has only been tested against a stand-in.

### Where it came from

The first project ran an earlier form of this from 2026-12-19. Claude Code coordinated, Kilo sessions with GLM-5.4 wrote the code in their own worktrees, and `ready/<ID>` branches signalled that work was finished. Its work log shows reviews by the coordinator finding real bugs that were fixed in a second round. Rickshaw takes the signal and the separation of roles from there.

## Open questions

| Question | State |
| :--- | :--- |
| Does Antigravity's app work as a lead? | Open, no item yet. From its command line, waiting in the background and being started both work (tested 2026-12-22) |

Who owns the risky areas of a project is for that project to decide, before its team joins.
