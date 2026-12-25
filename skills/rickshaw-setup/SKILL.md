---
name: rickshaw-setup
description: Set up or improve what a project tells its agents - write or rewrite AGENTS.md, split rules by area, choose and write the project's own skills, and turn rules that keep being broken into checks. Use after the first rickshaw install, when the user wants to create, shorten or review the project's rules or skills, or when agents keep making the same mistake, in a project that has .rickshaw/project.json. Not for one item's plan (use rickshaw-lead) or for new work (use rickshaw-intake).
---

# Set up a project's rules and skills

Rickshaw's skills say how work is done in every project. You write what is special to this one: its rules, its settings and its own skills. This is needed once at the start, and again when something is missing, wrong or too long.

Three rules have no exception:

- **Never guess** a risky area, an approval rule, or how the project makes versions and releases. Ask. If nobody can answer, leave it out and list it as open.
- **Never lose or weaken a rule.** An existing rule goes only if the user agreed to drop that rule.
- **Never edit what Rickshaw installed:** the `rickshaw-*` skills and `.rickshaw/documentation.md`. An upgrade replaces them.

## 1. Inspect

Work on a small branch from the latest main branch, or on the item's branch if there is an item. If there is uncommitted work, ask what to do with it first.

Read, and change nothing yet:

- the languages, and the commands that build, test, lint and check types. Run those that only check, to see that they work;
- `.rickshaw/project.json`, and whether it still holds placeholders in `<...>`;
- CI: what it runs, and on which systems;
- services, databases, migrations, web interfaces, and how it is deployed;
- how versions and releases were made until now: version files, tags, a changelog;
- every place that holds rules or skills: `AGENTS.md`, `CLAUDE.md`, also in subfolders, `.agents/`, `.claude/`, the folders of other agent tools, and the documents they link.

An existing rule is the project's rule until the user says otherwise. Two rules that contradict each other are a question for the user.

## 2. Ask

Show in a few lines what you found, then ask only what the files do not answer:

- Which areas are risky, and who approves a change there? You may name candidates that you saw, such as payments or sign-in, but the user decides.
- What must never happen without approval?
- Who may approve and merge, and does the project have other developers?
- Does the project bump versions? If so, when, where, and who decides on the number?
- How does it reach its users, and what do Staged and Live mean here?
- Which mistakes do agents make here again and again?

Do not write a guess into a file for the user to correct later. It would be read as a rule.

## 3. Choose the layers

Put each rule in the first place that fits. Most projects need no scoped rules.

| Layer | Holds | When |
| :--- | :--- | :--- |
| `AGENTS.md` | What every session must know | Always |
| `.agents/rules/<topic>.md` | Many rules about one area, such as tenancy, sign-in or the user interface | Only in a large repository or one with several areas, where they would make `AGENTS.md` too long |
| `.agents/skills/<name>/SKILL.md` | A procedure with steps | A task comes back, and is easy to get wrong |
| The `verify` command and CI | What a program can check | A rule is broken repeatedly, or must hold without exception |

**Scoped rules.** `AGENTS.md` links each file in a short table, such as "When you change sign-in, read `.agents/rules/auth.md`". Do not rely on settings at the top of the file that make one tool load it by itself (`trigger:`, `paths:`, `globs:`): other tools ignore them. A rule about approval or a risky area stays in `AGENTS.md`, at least in one line. Do not create a file for the workflow, which Rickshaw's skills hold, or for general principles: rules for the whole repository go in `AGENTS.md`, reasons in ADRs.

**Checks.** If agents break a rule again and again, do not write it a second time in stronger words. Suggest a lint rule, a test or a script that `verify` and CI run. Confirm that it fails when the rule is broken. Then shorten the rule to what the check does not say. Hooks of one agent tool may help on one computer, but are never the only protection, because other tools do not run them.

## 4. Write `AGENTS.md`

Aim for about 60 to 100 lines. This is a guide, not a limit: never drop a rule to reach it. Write short instructions that somebody can check: "Run `make test` before every commit", not "Take care of quality".

| Section | Holds |
| :--- | :--- |
| Beginning | What the project is, in one sentence, and its main folders, one line each |
| Checks | The commands, and a link to `docs/development.md` for details, if it exists |
| Risky areas and approval | What a person confirmed: the areas, who approves, and what is never done without asking |
| Commits and versions | The project's commit style, and how it bumps versions, if it does |
| Statuses | What Live means here, and Staged if the project uses it |
| Documents | The link to `.rickshaw/documentation.md`, if the project follows that standard, with its own documents and exceptions |
| Where to look | Only if there are any: the table of scoped rules, and the project's own skills |

Leave out a section that has nothing to say.

These do not belong in it:

- Rickshaw's own workflow, such as items, parts and reviews: the `rickshaw-*` skills hold it;
- procedures with steps: a skill;
- how the system works: `docs/architecture.md`;
- why something was chosen: `docs/adr/`;
- pieces of code and full lists of files, because they are soon out of date;
- what any agent does anyway, and what a check already says clearly.

If the project does not follow the documentation standard, use its own places instead of the documents named here.

`CLAUDE.md` holds only the line `@AGENTS.md`.

### Rewrite an existing one

Nothing may be lost, so work from a list and not from memory:

1. List every rule in the files that you will change, `CLAUDE.md` included. One sentence can hold several.
2. Give each rule one result: **kept**, **moved** to a file that `AGENTS.md` links or to a skill, **replaced by a check** that you saw fail, or **drop?**. Something that is wrong, out of date or that Rickshaw's skills already say is a "drop?", not a silent deletion.
3. Shorter wording must keep the meaning: who, when, "never", "always" and every exception. A rule about safety or approval keeps its strength. If you are not sure that it does, keep the old words.
4. Show the user the list as a short table, "Rule | Result | Where", with every "drop?" as a question. Group rules that stay as they are.
5. Change the files only after the answer. A rule without a clear yes stays.
6. Compare the old files with the new ones, `git diff` included, and go through the list once more.

## 5. Settings and project skills

Replace the placeholders in `.rickshaw/project.json` with what you found and what the user told you. `verify` must fail when a check fails: try it with a deliberate fault, then undo that. Never put a token in the file. Then run `rickshaw doctor`.

Suggest a skill only for something that the project has and does repeatedly:

| The project has | Worth considering |
| :--- | :--- |
| A database, migrations or stored documents with a structure | `schema-change`: how to write, test and undo such a change |
| Several services or modules built the same way | `add-endpoint` or `add-module`: which files, in which order, and which existing one to follow |
| A web interface | Rickshaw's optional `ui-check`: add it to `skills` in `.rickshaw/project.json` and run `rickshaw install`. Do not write your own |
| A check that needs knowledge of its subject, such as prices or medical data | A skill for that check |

Do not repeat what a `rickshaw-*` skill does, such as planning, reviewing or opening pull requests. One or two good skills are better than many. Let the user choose before you write any.

Each one is two real files, never symlinks:

- `.agents/skills/<name>/SKILL.md`: at the top `name` and a `description` that says what it does and when to use it, because tools choose a skill by its description. Then the steps, the commands, an existing example in the code to follow, and how to tell that it worked. Rules without steps belong in `AGENTS.md` or a scoped file.
- `.claude/skills/<name>/SKILL.md`: the same `name` and `description`, then only "Read `.agents/skills/<name>/SKILL.md` and follow it exactly."

The name never starts with `rickshaw-`. If a skill or a rule exists only in the folder of one tool, move it to `.agents/` or `AGENTS.md`, and let that tool's file point there.

## 6. Check and hand over

1. Every link leads to a file that exists, and every command that you wrote down works. Say which ones you could not run.
2. Each fact has one home; other places link to it.
3. Every risky area, approval rule and version rule was there before or came from the user. Say which.
4. Run the `verify` command.
5. Show the user the result: the new `AGENTS.md`, what moved where, what was dropped with their consent, and what is still open.
6. Changed rules affect all later work, so get a review by a fresh session or subagent that follows the `rickshaw-review` skill (`.agents/skills/rickshaw-review/SKILL.md`). Its scope is the table from step 4, or the user's answers if there was no `AGENTS.md` before.
7. Commit in the project's style, and follow the `rickshaw-pr` skill (`.agents/skills/rickshaw-pr/SKILL.md`). Never push or merge without the user's approval.

For later upkeep, do only the steps that the request needs. A single new rule needs no full inspection, but step 6 still applies to it.
