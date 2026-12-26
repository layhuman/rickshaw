# ADR 0004: Real copied files with version stamps for agent rules and skills

Date: 2026-12-23
Status: accepted

## Context

Different agent tools read rules and skills from different locations: most tools read `AGENTS.md` and `.agents/skills/`, while Claude Code reads `CLAUDE.md` and `.claude/skills/`. Symlinks fail unreliably on Windows and do not satisfy Claude Code's wrapper expectations. At the same time, core Rickshaw skills and the documentation standard need safe upgrades without silently overwriting hand edits or conflicting with a project's own files.

## Decision

- Make `AGENTS.md` and `.agents/skills/` the single source of truth for rules and skills, with real files in `CLAUDE.md` (`@AGENTS.md`) and `.claude/skills/<name>/SKILL.md` (thin wrappers pointing to `.agents/skills/<name>/SKILL.md`). Never use symlinks.
- `rickshaw install` copies core skills (`skills/`), selected optional skills (`optional-skills/` listed in `project.json`), and `standard/documentation.md` (as `.rickshaw/documentation.md`) into the project, stamping each file with the Rickshaw version and a content hash.
- On upgrade, `install` checks every target before writing, refuses to overwrite hand-edited files or downgrade to an older version without `--force`, never follows symlinks or replaces directories, and deletes deselected optional skills only when their stamp proves they are unedited.
- Every installed skill carries its version so the CLI warns when a developer's global `rickshaw` binary is older than the project's skills.

## Consequences

- Every change to a command, skill or `standard/documentation.md` must bump `package.json`.
- Teams get skill updates automatically when they pull, and get a clear warning if their local CLI is behind.
- Projects can add their own rules (`AGENTS.md`, `.agents/rules/`) and non-`rickshaw-*` skills without touching installed core files.
