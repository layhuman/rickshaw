# ADR 0006: YouTrack token trust boundary

Date: 2026-12-23
Status: accepted

## Context

`.rickshaw/project.json` is committed to the repository and shared across the team, including `tracker.url` for YouTrack. If Rickshaw sent a developer's personal `YOUTRACK_TOKEN` blindly to whatever `tracker.url` is in `project.json`, or followed HTTP redirects with the `Authorization` header, a tampered commit or branch could exfiltrate tokens.

## Decision

- Read the YouTrack token only from the developer's environment (`YOUTRACK_TOKEN`), never from repository files, and never print or include it in errors.
- Validate the token character set before sending and send requests through an isolated helper (`lib/trackers/request.mjs`) that does not follow HTTP redirects.
- Allow sending the token only over HTTPS to `*.youtrack.cloud` (no embedded credentials, no trailing slash) or to a self-hosted host that the developer explicitly repeats in their own `YOUTRACK_URL` environment variable.

## Consequences

- A pull request or malicious branch cannot redirect a developer's `YOUTRACK_TOKEN` to an attacker-controlled server by editing `.rickshaw/project.json`.
- Developers using a self-hosted YouTrack server must set both `YOUTRACK_TOKEN` and `YOUTRACK_URL` in their shell environment.
- `lib/trackers/youtrack.mjs`, `lib/trackers/request.mjs` and `lib/config.mjs` are marked as risky areas in `AGENTS.md` and require approved plans and fresh independent reviews.
