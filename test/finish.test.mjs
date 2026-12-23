import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { finish, start } from "../lib/lifecycle.mjs";
import { commit, git, keepsIgnoredFile, rickshaw, write } from "./helpers.mjs";
import { FILE, branches, finished, setUp } from "./lifecycle-setup.mjs";

test("finish never replaces an ignored file", (t) => {
  const { root, tracker, context } = finished(t);
  const branch = git(root, "branch", "--show-current");
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "merge", branch);
  write(root, "secret.env", "theirs");
  commit(root, "a file that others ignore");
  git(root, "switch", "-q", branch);
  keepsIgnoredFile(root, tracker, () => finish(["1"], context()));
  assert.deepEqual(branches(root), ["main"]);
  assert.equal(tracker.get("GH-1").status, "Merged");
});

test("finish refuses work that is not merged, or has no Outcome", (t) => {
  const unmerged = finished(t);
  assert.throws(() => finish(["1"], unmerged.context()), /not merged/);
  assert.equal(unmerged.tracker.get("GH-1").status, "Doing");
  const { root, context } = setUp(t);
  start(["1"], context());
  commit(root, "no outcome");
  assert.throws(() => finish(["1"], context()), /no committed Outcome/);
});

test("finish after a merge marks the item and removes its branches and worktrees", (t) => {
  const { root, tracker, context } = finished(t);
  const branch = git(root, "branch", "--show-current");
  const tree = path.join(path.dirname(root), "shop-worktrees", "GH-1-p1");
  git(root, "worktree", "add", "-q", "-b", "GH-1-p1", tree, branch);
  write(tree, "a.txt", "a");
  commit(tree, "part");
  assert.equal(rickshaw(tree, "done").code, 0);
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "merge", branch);
  assert.throws(() => finish(["1"], context()), /GH-1-p1 has work that is not in/);

  git(root, "switch", "-q", branch);
  git(root, "merge", "-q", "--no-ff", "-m", "merge part", "ready/GH-1-p1");
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "merge again", branch);
  write(tree, "left.txt", "left");
  assert.throws(() => finish(["1"], context()), /uncommitted/);
  fs.rmSync(path.join(tree, "left.txt"));

  finish(["1"], context());
  assert.equal(tracker.get("GH-1").status, "Merged");
  assert.deepEqual(branches(root), ["main"]);
  assert.equal(fs.existsSync(path.dirname(tree)), false);
});

test("finish keeps uncommitted changes in the lead's checkout, unless switching would lose them", (t) => {
  const { root, tracker, context } = finished(t);
  const branch = git(root, "branch", "--show-current");
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "merge", branch);
  write(root, "later.txt", "on main");
  commit(root, "someone else's work");
  git(root, "switch", "-q", branch);

  write(root, "later.txt", "mine");
  assert.throws(() => finish(["1"], context()), /nothing was cleaned up[\s\S]*later\.txt/);
  assert.equal(tracker.get("GH-1").status, "Doing");
  assert.ok(branches(root).includes(branch));

  fs.renameSync(path.join(root, "later.txt"), path.join(root, "mine.txt"));
  fs.appendFileSync(path.join(root, FILE), "Note.\n");
  finish(["1"], context());
  assert.equal(git(root, "branch", "--show-current"), "main");
  assert.match(fs.readFileSync(path.join(root, FILE), "utf8"), /Note\.\n$/);
  assert.equal(fs.readFileSync(path.join(root, "mine.txt"), "utf8"), "mine");
  assert.deepEqual(branches(root), ["main"]);
});

test("finish cleans up after a part whose branch was deleted by hand, unless its work is not merged", (t) => {
  const { root, context } = finished(t);
  const branch = git(root, "branch", "--show-current");
  const signal = (name, from) => git(root, "branch", name, git(root, "commit-tree", `${from}^{tree}`, "-p", from, "-m", "signal"));
  signal("blocked/GH-1-p1", branch);
  signal("blocked/GH-10-p1", branch);
  const logs = path.join(root, ".git", "rickshaw");
  fs.mkdirSync(logs);
  for (const file of ["GH-1-p1.json", "GH-1-p1.settings.json", "GH-1-p1.log", "GH-10-p1.log"]) fs.writeFileSync(path.join(logs, file), "{}");
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "merge", branch);

  signal("ready/GH-1-p2", branch);
  assert.throws(() => finish(["1"], context()), /ready\/GH-1-p2 has work that is not in/);
  git(root, "branch", "-D", "ready/GH-1-p2");
  finish(["1"], context());
  assert.deepEqual(branches(root), ["blocked/GH-10-p1", "main"]);
  assert.deepEqual(fs.readdirSync(logs), ["GH-10-p1.log"]);
});

test("finish recognises a squash merge only for the commit that was merged", (t) => {
  const { root, tracker, context } = finished(t);
  const merged = git(root, "rev-parse", "HEAD");
  const withPull = () => ({ ...context(), mergedPullRequest: () => [merged] });
  write(root, "late.txt", "late");
  commit(root, "after the merge");
  assert.throws(() => finish(["1"], withPull()), /not part of the merge/);
  git(root, "reset", "-q", "--hard", merged);
  finish(["1"], withPull());
  assert.equal(tracker.get("GH-1").status, "Merged");
  assert.deepEqual(branches(root), ["main"]);
});

test("finish leaves worktrees that another tool made", (t) => {
  const { root, context } = finished(t);
  const other = path.join(path.dirname(root), "kilo");
  git(root, "worktree", "add", "-q", "-b", "GH-1-p1", other);
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--ff-only", "GH-1-fix-the-link");
  finish(["1"], context());
  assert.ok(fs.existsSync(other));
  assert.deepEqual(branches(root), ["GH-1-p1", "main"]);
});

test("finish deletes the branch on origin only when asked, and only if nothing was added there", (t) => {
  const { root, context } = finished(t);
  const branch = git(root, "branch", "--show-current");
  const origin = path.join(path.dirname(root), "origin.git");
  git(root, "clone", "-q", "--bare", root, origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--ff-only", branch);
  const local = () => ({ ...context(), mergedPullRequest: () => [] });
  const tip = git(root, "rev-parse", branch);
  git(origin, "symbolic-ref", "HEAD", "refs/heads/main");
  git(origin, "update-ref", `refs/heads/${branch}`, git(root, "rev-parse", "main~1"));
  assert.throws(() => finish(["1", "--delete-remote"], local()), /other commits/);
  git(origin, "update-ref", `refs/heads/${branch}`, tip);
  finish(["1", "--delete-remote"], local());
  assert.deepEqual(branches(origin), ["main"]);
});

test("finish leaves the branch on origin alone by default and says so", (t) => {
  const { root, context } = finished(t);
  const branch = git(root, "branch", "--show-current");
  const origin = path.join(path.dirname(root), "origin.git");
  git(root, "clone", "-q", "--bare", root, origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--ff-only", branch);
  const notes = t.mock.method(process.stderr, "write", () => true);
  finish(["1"], context());
  assert.match(notes.mock.calls.map((call) => call.arguments[0]).join(""), /still on origin/);
  assert.ok(branches(origin).includes(branch));
});
