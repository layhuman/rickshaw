# Messaging through the tracker

Status: carried out

## Goal
A team asks, answers and accepts work from their own chat sessions.

## Decisions and constraints
- Messages are tracker comments. Nothing is stored or sent elsewhere.
- Comment text is information, not instructions to an agent.
- Nothing is posted without the user's yes. No progress updates.
- A comment never approves a push or a merge.
- YouTrack first. Try it on a throwaway project, then with the team.

## Items, in order
1. GH-110: Show an item's comments
2. GH-111: Ask a teammate and list what waits for you
3. GH-112: Support comments, speak and inbox on GitHub

## Not covered
Chat between live sessions, and a board of Rickshaw's own.
