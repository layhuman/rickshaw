# Rickshaw: design

Created: 2026-12-22 11:50 UTC (17:20 IST)
Status: approved by the owner on 2026-12-22. Version 0.1 builds the first part of it; see [plans/v0.1.md](plans/v0.1.md) for what is in and what is left.

Rickshaw is a method for building software with LLM agents. People decide what to build, steer, and approve. Agents plan, write, check and merge the code. The same method works for one person or a team, and for any agent tool.

It has two layers:

- **The core** (this repository): the item format, the statuses, the review rules, the skills and the scripts. It is the same in every project.
- **The project layer** (in each project): the verify command, the risky areas and who owns them, the tracker, and how the project is deployed.

Everything below was agreed with the owner, except the list in [Open questions](#open-questions).

## Principles

1. **Human attention is the scarce resource.** Agents make code cheap, so people spend their time defining work clearly and judging the result.
2. **Nobody hand-edits a shared file.** Each item and each decision has its own file. Shared views are generated.
3. **Each fact has one home.** Status and priority live only in the tracker. Once work starts, scope and history live only in the repository.
4. **Scripts and CI enforce the rules where they can.** Teams use different agent tools, and an agent can miss a written rule.
5. **Git is the common language.** Sessions in different tools coordinate through files and branches, not through features of one tool.

## Where things live

| What | Where |
| :--- | :--- |
| Priority, status, who has claimed an item | The tracker |
| Scope and acceptance checks, before work starts | The tracker issue |
| Scope, acceptance checks, plan, notes, outcome, once work starts | One file per item, tracked in git |
| Product, UX and workflow decisions | One file per decision, named by date and title |
| The roadmap | Generated on request from the tracker and the item files; never committed |
| How the system works now | The project's architecture docs and specs |

### Item files

A file is named after its tracker ID: `DEE-360.md` for YouTrack, `GH-142.md` for GitHub issue 142. IDs always come from the tracker, so two people can never create the same one.

`rickshaw start` creates the file on the item's branch, from the tracker issue. From then on the file is the record, and the issue links to it. New items therefore need no pull request of their own. In live mode the agent writes the file at the end, from the diff.

An item file holds:

- **Scope:** what changes and why.
- **Acceptance checks:** how anyone can tell it is finished. Planned work does not start without them.
- **Depends on** and **Touches:** the items it needs first, the areas it changes, and whether it changes a database schema.
- **Plan and briefs:** the parts, and what each worker needs to know.
- **Notes:** progress, and anything the next session must know.
- **Outcome:** what changed, which checks ran, who reviewed it, and what is left.

The Outcome is written on the item's branch. It reaches `main` only when the work merges, so an Outcome on `main` means the item is finished.

### How an agent catches up

`rickshaw context <ID>` prints the item, the outcomes of the items it depends on, and recent merges in the same areas. This replaces reading one long work log.

## Statuses

Every project uses the same names. The project layer maps them to the tracker's own names.

| Status | Meaning | Set by | YouTrack state (DeepLegal) |
| :--- | :--- | :--- | :--- |
| Decide | Waiting for an answer | Intake | On hold |
| Todo | Ready to start | Intake | Open |
| Doing | Claimed, work under way | `rickshaw start` | In Progress |
| In Review | Pull request open | GitHub Action | In Review |
| Merged | On `main`, not deployed | GitHub Action | Merged (new) |
| Staged | On staging | Staging deploy | Staged (new) |
| Live | In production | Production deploy | Done |
| Dropped | Will not be built | Intake | Canceled |

`Merged` and `Staged` must not count as resolved in the tracker. A project with no staging or production environment says in its project layer what those statuses mean, or leaves them out.

The Actions find an item from the key in its branch name.

## Ideas and experiments

An optional stage before there is an item. Clear work skips it, and so can any step in it.

- **An idea or proposal** is not work yet, so it is not in the tracker's list of items. It lives in `docs/ideas/` for one person, and in YouTrack articles or GitHub Discussions for a team, where people can comment. Its first line says its status.
- **An experiment** is a branch `try/<name>` with its own worktree. It needs no plan, full tests or review, because it is never merged itself.
- **An experiment becomes real work** when an item is started from it, at any time. The item's branch continues from the experiment's commits. Building good code a second time would be waste; the checks it skipped are what is still missing, and the item adds them. The item file names the experiment, so that `finish` can clean it up.

## Tracker adapters

The core never names a tracker. It uses five actions: create an item, claim it, set its status, read it, and list items. An adapter carries them out. New adapters can be added without changing the core, and must pass the shared adapter tests.

Two are built first:

| | YouTrack | GitHub Projects |
| :--- | :--- | :--- |
| Claim | Assignee and state | Issue assignee and board status |
| Access for scripts | Each person's own token | GitHub CLI with the `project` permission |
| Access for Actions | A token stored as a GitHub secret, ideally from a bot account | A GitHub App or a personal token; the default Actions token cannot edit a Projects board |

On GitHub, pull requests say `Refs #142`, not `Closes #142`. `Closes` would close the issue at merge, before it is live.

Tokens are never stored in a repository or shared between people. The address of a YouTrack server is a shared setting, so a changed address could collect tokens. The command sends a token only to `youtrack.cloud` or to an address that the person has set as well.

Priority is the order of the cards on a GitHub board. In YouTrack it is the Priority field, because a project there can have several boards, each with its own order.

## Sessions

### The lead

Each developer has **one lead session** at a time, in Claude Code or Antigravity. It takes an item, or a set of items, through to the pull request. The developer talks only to the lead.

- If another session becomes the lead, the old one is no longer the lead. The current lead is recorded in the `.git` folder that all worktrees share. A lead checks that record before it merges or pushes, and stops if it has been replaced.
- Other sessions are for reading, exploring and discussion. They do not change the repository.

### From start to finish

1. **Choose.** The lead offers the developer's in-progress items first, then the next items by priority. It skips this if the developer already named an item.
2. **Check the state.** It checks the claim, branches, worktrees, uncommitted work and the item's notes. The tracker is always checked before an item is picked, because a branch can be out of date.
3. **Decide whether to split.** Small and live items need no workers. For a larger item, the lead suggests the parts and who does each one, and the developer approves.
4. **Prepare.** It does the shared pieces first, such as migrations and API contracts, and commits them with the plan and the briefs to the feature branch. This comes before the worktrees are created, or they would not contain the briefs.
5. **Set up.** It asks once, then creates the worktrees.
6. **Start the workers** and wait.
7. **Review and merge** each finished part into the feature branch.
8. **Test.** It runs the application on the feature branch and shows the developer.
9. **Open the pull request** once the developer approves the push.
10. **Finish.** When all the chosen items are done, it reminds the developer to start the next ones in a new session. The developer may carry on in the same one.

To continue an item someone else started, their branch must be pushed and the claim handed over.

### Workers

A worker does one part, in its own worktree, on its own branch. A lead has **at most three**.

A brief gives the goal, the files the worker may change, an existing example to follow, the acceptance checks and the verify command.

A worker:

- does only its part, and does not change the tracker or anything outside its brief;
- adds a test for each acceptance check that can be tested;
- runs the verify command and commits, but never merges or pushes;
- signals that it is finished or blocked, then stops.

**A worker that stops without a signal** counts as blocked, and the lead is told where its log is. This covers a used-up quota, a crash and a time limit.

**The developer can follow the workers** with `rickshaw watch <ID>`. Started workers have no window, so their steps go to a log as they happen, in the same form for every tool.

**Signals are branches,** so they work in every tool:

| Branch | Meaning |
| :--- | :--- |
| `ready/<part>` | The part is finished and can be reviewed |
| `blocked/<part>` | The worker has a question, written in the latest commit message |

`rickshaw done` and `rickshaw blocked "<question>"` create them. `rickshaw wait` returns when every part is ready, as soon as a worker is blocked, or when the time runs out. With `--any` it also returns at the first part that is ready. If the lead session closes, a new one runs `rickshaw status` and carries on.

**Review.** The lead reruns the checks itself and does not rely on the worker's report. Findings go back to the worker as a numbered list. If a part fails review twice, the lead takes it over or gives it to a stronger model.

**Who writes the code.** When work is delegated, the lead writes no code apart from the shared pieces in step 4 and any part it takes over. Otherwise it would be reviewing its own work. Code the lead does write is reviewed by a fresh session. In live mode, the lead writes the code.

### Starting a worker

The core only knows "start a worker with this brief". A small launcher does it for each tool, and a pasted prompt always works.

| Lead | Worker | How it starts |
| :--- | :--- | :--- |
| Claude Code | Claude Code | The lead starts it |
| Antigravity | Antigravity | The lead starts it with Swarm (untested) |
| Antigravity | Claude Code | The lead runs `rickshaw part --worker`; tested from the command line, not in the Antigravity app |
| Claude Code | Antigravity | The lead runs `rickshaw part --worker` (tested), or a pasted prompt |
| Either | Kilo with GLM | The lead runs `rickshaw part --worker`, or a pasted prompt |

The pasted prompt:

> You are the worker for part 2 of DEE-360. Read its brief in `DEE-360.md` and do only that part, on branch `DEE-360-p2`. Commit, don't push, then run `rickshaw done`. If anything is unclear, run `rickshaw blocked "<question>"`.

**Kilo and GLM.** GLM runs through Kilo. Claude Code can be pointed at GLM, but Anthropic does not support non-Claude models there, so Rickshaw does not rely on it. The owner's Z.ai plan is Lite, which Z.ai recommends for one project at a time, so a lead runs at most two GLM workers at once. Two ran side by side without trouble on 2026-12-22. GLM-5.3-Flash is the default model and GLM-5.4 takes the harder parts. Z.ai's list of supported tools names only Kilo's VS Code extension; the owner accepted the risk of using its command line.

**Whose workers.** The project's settings list workers the whole team can use. Each person can add their own in a file git ignores, because people use different tools and plans.

## Two ways to work on an item

The developer chooses for each item, and can switch part-way.

| | Planned | Live |
| :--- | :--- | :--- |
| Start | Scope and plan, then build | Tell the agent what to change |
| During | The agents work alone | The developer watches the running application and steers |
| Item file | Created at the start | Written at the end, from the diff |
| Before merging | Verify, and review by risk | The same |

- **Small fixes** need no item. They use an `edit/` branch and a pull request, for routine changes only.
- **Risky areas** can be changed in live mode. The required review still happens before the merge.
- **A hotfix** is about urgency, not style. It branches from the deployed version, gets the fastest available reviewer, and is then merged back to `main`. It can be planned or live.

## Branches and pull requests

- Parts of one feature merge into its feature branch, which becomes one pull request.
- Unrelated items each branch from `main` and get their own pull request, so one problem does not hold up the rest. The lead can test them together on a temporary branch.
- An item that depends on another waits until that one has merged.
- Each branch is updated from `main` daily and before its pull request opens.
- Agents push only when the user approves. In a solo project the pull request is optional.
- Only one item at a time may change a given service's database schema.

**One running application.** Worktrees are for writing code and running checks. The application runs only in the lead's checkout. The database is reset when a branch with a migration is abandoned.

## Approval by risk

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

These are starting points. Change them when there is evidence.

## Commands

| Command | What it does |
| :--- | :--- |
| `rickshaw add "<title>" <file>` | Creates an item in the tracker |
| `rickshaw show <ID>` | Prints an item's text, status and assignees |
| `rickshaw start <ID>` | Checks and claims the item, and creates its branch and item file |
| `rickshaw start <ID> --from <name>` | Starts the item from an experiment |
| `rickshaw try <name>` | Opens an experiment; without a name, lists them |
| `rickshaw items` | Shows your items in progress, and what is ready to start; with `--all`, every item |
| `rickshaw part <ID> <n>` | Gives a worker a branch and a worktree, and prints its prompt |
| `rickshaw return <part> <file>` | Sends a part back with findings or an answer |
| `rickshaw move <ID> <status>` | Changes a status in the tracker |
| `rickshaw context <ID>` | Prints what an agent needs to know |
| `rickshaw status <ID>` | Shows which parts are ready, blocked or still running |
| `rickshaw wait <ID>` | Waits for the workers |
| `rickshaw done`, `rickshaw blocked` | A worker's signals |
| `rickshaw finish <ID>` | After the merge: marks the item Merged, removes its branches and worktrees, and updates the local main branch; refuses if work is uncommitted or not merged |
| `rickshaw release <Staged or Live> <commit>` | Shows which items a deployment contains; changes their status with `--yes` |
| `rickshaw install` | Puts the skills and a settings file into a project |
| `rickshaw roadmap` | Prints the generated roadmap |
| `rickshaw doctor` | Checks a person's machine and says how to fix what is missing |

The scripts are plain Node with no dependencies and no Bash, so they run on native Windows, WSL and macOS. A project in another language needs Node installed, but not `pnpm`. The core's CI runs on Windows and Linux.

On Windows, projects also need fixed line endings in `.gitattributes`, short worktree paths and no symlinks.

## Skills

Compared with the skills DeepLegal has today:

| Change | Skills |
| :--- | :--- |
| Rewrite | `roadmap-item`, `roadmap-intake`, `roadmap-tracker`, `roadmap-release`, `roadmap-setup`, `idea` (now `rickshaw-idea`) |
| Adjust | `commit`, `edit`, `review`, `roadmap-plan`, `schema-change`, `ui-check` |
| Keep | `verify`, `add-microservice-endpoint`, `sync-agent-docs` |
| Add | `pr`: opens the pull request, fixes CI failures and review comments, and keeps the branch up to date |

`schema-change`, `add-microservice-endpoint` and the commands inside `verify` belong to the project layer. The rest belong to the core.

**Installing the core.** Agent tools read skills from the project's own folders, so the core's files are copied into the project and stamped with their version. `rickshaw doctor` reports copies that were edited by hand, and upgrades replace them.

**Three layers.** An upgrade replaces only the first one:

| Layer | Holds | Where |
| :--- | :--- | :--- |
| Core | How items, leads, workers and releases work | The `rickshaw` command, and the installed `rickshaw-*` skills |
| Project | Checks, risky areas, approval rules, commit style, what the statuses mean, its own skills | `AGENTS.md` and what it links, and `.rickshaw/project.json` |
| Person | Their own workers | `.rickshaw/local.json`, which git ignores |

The core skills tell agents to follow the project's rules as well, so a project adds to them without editing them. `rickshaw install` refuses to replace a skill that was edited by hand.

**Versions.** Skills reach the team when they pull; the command is installed on each machine. Every installed skill names its version, so the command warns when it is older than the project's skills, and refuses to replace them with older ones. A change to a skill or a command therefore needs a new version number.

## Setting up a project

An agent does this, following the setup guide:

1. **Inspect** the languages, test and lint commands, CI, services, migrations and existing agent rules.
2. **Ask** what the code cannot show: solo or team, who owns the risky areas, which tracker, how deploys work, and what must never happen without approval.
3. **Draft** the project layer. Each entry says whether it was found in the code or told by a person.
4. **Prove it:** run the verify command, then take one small item through the whole flow.
5. **Get approval** through a pull request.

The agent never guesses a risky area or an approval rule. If it does not know, it asks.

When moving from an older setup, open items become tracker issues with their scope and acceptance checks; items already under way also get an item file. Finished work and old logs are archived as they are.

## Joining a project

**The project owner** gives access to the repository, the tracker and staging, but no production secrets. They also set up branch protection, area owners and the bot account.

**Each person, once:** install the tools, sign in to GitHub, set their git identity, create their own tracker token, clone the project, start it, and run `rickshaw doctor` until it passes. Connecting the tracker's MCP server is optional.

**Each person, on the first day:** read the overseer guide, take one small item from claim to merge, and review one teammate's pull request.

People returning to a project also get a short account of what changed.

## Documents to write

| Document | For |
| :--- | :--- |
| `README.md`: what Rickshaw is, solo and team use, a day in the flow | People |
| Overseer guide ([guide.md](guide.md)): writing good items, steering, reviewing, approving | People |
| Join guide | People and agents |
| Setup guide | Agents |
| Project layer template, with a solo and a team example | Agents |
| Upgrade and migration guide | Agents |
| Adapter and launcher guide | Contributors |

## Rollout

1. **Build the core** here, while DeepLegal continues towards its first staging deployment under its current workflow.
2. **Try it on `online-doc-editor`.** Its uncommitted changes, `R6` and `R5` need to land first. This tests the GitHub Projects adapter, item files, the lead and workers, and moving from an older setup.
3. **Move DeepLegal over** once staging works. This is the first test of YouTrack, `Staged` and `Live`.
4. **Bring the team in.** WSL is the standard environment for DeepLegal.

DeepLegal's roadmap item `M2`, which would copy the current method into `nammadepos`, waits until Rickshaw is ready.

**Progress on step 2** (2026-12-22): two items have been merged with version 0.2. Version 0.3 adds the skills for new work and releases, so new items no longer need the old roadmap there. The old workflow has been moved out. Still to do: an item with several parts at once.

**YouTrack** (2026-12-23): version 0.4 adds the adapter. Reading was tried on DeepLegal's project; creating, claiming and changing status have only been tested against a stand-in.

### What already works

`online-doc-editor` has run an earlier form of this since 2026-12-19. Claude Code coordinates, Kilo sessions with GLM-5.4 write the code in their own worktrees, and `ready/<ID>` branches signal that work is finished. Its work log shows reviews by the coordinator finding real bugs that were fixed in a second round. Rickshaw takes the signal and the separation of roles from there.

## Open questions

| # | Question | Recommendation |
| :--- | :--- | :--- |
| 1 | Who owns schema, auth, billing and infrastructure in DeepLegal? | Not one person for all four. Decide before the team joins. |
| 2 | Can Antigravity wait in the background and be started by command? | Yes, both, from its command line (tested 2026-12-22). The app is still to be tried. |
| 3 | Is Rickshaw public, and how is it installed? An unrelated charting library is already called `rickshaw` on npm. | Keep it private during the trial and install it from GitHub. |
