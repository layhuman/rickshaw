---
id: GH-8
title: Try writing to a real YouTrack project
issue: https://github.com/layhuman/rickshaw/issues/8
touches: lib/trackers/youtrack.mjs, test/fake-youtrack.mjs, README.md, docs/design.md
depends: nothing
schema: no
---

# GH-8: Try writing to a real YouTrack project

## Scope

The YouTrack adapter (0.4.0) has read a real project, but creating, claiming, releasing an item and changing its status have only been tested against the stand-in in `test/fake-youtrack.mjs`. The first project on YouTrack cannot switch to Rickshaw before this is known to work.

Try it once on the owner's real YouTrack project, with one clearly named test issue: create it, claim it, release it, claim it again, move it through every status, and leave it as Dropped.

Before starting:

- The owner replaces their YouTrack token, because a test once sent it to a wrong address. Never print a token or put it in a file.
- The owner approves the exact steps. Teammates may get notifications from the issue.

Finished when:

- every step has worked and was confirmed by reading the issue back;
- the stand-in behaves like the real server wherever a difference was found, with a test for it;
- the README and the design document no longer say that writing is untried.

This repository's records must not name the private project.

## Acceptance checks

- Each step under "The trial" has worked on the real project, and the issue was read back after it with the expected status and assignee.
- The test issue is left as Dropped.
- Every difference between the real server and `test/fake-youtrack.mjs` is corrected in the stand-in, with a test that fails without the correction, or there was none.
- The README and `docs/design.md` no longer say that writing is untried.
- Nothing in the repository, its commits or the pull request names the private project, its address or its people.

## Plan

No parts: the lead does it, together with the owner.

**Before the trial.** The owner confirms that the token was replaced, says which project to use, and approves the steps below. The lead first runs `rickshaw doctor` there, which only reads. If it reports a problem with the states or the assignee, the trial does not start.

**The trial.** A small script outside this repository calls the real adapter (`openTracker`) with that project's settings, because no command releases an item. It stops at the first step that does not give the expected result, says what was done, and never prints the token. It touches only the issue that it created.

1. Create one issue, "Rickshaw test, please ignore", as Todo. Its text says that it can be ignored.
2. Claim it, release it, and claim it again.
3. Set each status in turn: Decide, Todo, Doing, In Review, Merged, Staged if the project has it, Live.
4. Set it to Dropped, and leave it there.

After every write, the issue is read back.

**Comparing with the stand-in.** The script also compares the shape of the real answers (names and types of fields, status codes, never the contents) with those of the stand-in, for the same requests.

**Afterwards.** Correct the stand-in and the adapter where they differ, each with a test. Update the README and the design document. A change to the adapter gets a new version; it is a risky area, so it also gets a fresh review.

## Notes

- The owner replaced the token and approved the steps on 2026-12-23.
- Not covered by one account: refusing to claim an issue that someone else holds. The stand-in tests cover it.

## Outcome

- **Trial, 2026-12-23:** every step of the plan worked on the owner's real project, and was confirmed by reading the issue back: creating, claiming, releasing, claiming again, and all eight statuses. The test issue is left as Dropped. Before it, `rickshaw doctor` found no problem there.
- **Differences:** the adapter needed no change. The stand-in was too lenient: it returned fields that a request had not asked for, had no `$type` on most objects, and had no custom fields that the adapter does not know. It now behaves like the real server there, and a new test fails without that.
- **Documents:** the README and the design document no longer say that writing is untried.
- **Names:** an old plan named the private project, and the examples in the tests and in one message used its key. Both are replaced by invented ones. They remain in the git history.
- **Version:** 0.8.1, because the example in that message changed.
- **Review:** a fresh subagent. It found no fault in the code. Its points about names, a comment and one assertion are dealt with.
- **Checks:** `npm test` passes on Linux. The result on Windows is in the pull request.
- **Not tried:** refusing an issue that someone else holds needs a second account, and a server outside `youtrack.cloud` was not used.
