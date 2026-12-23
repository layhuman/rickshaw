import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../lib/config.mjs";
import { Git } from "../lib/git.mjs";
import { add, finish, items, move, release, show, start } from "../lib/lifecycle.mjs";
import { fakeTracker } from "./fake-tracker.mjs";
import { commit, git, keepsIgnoredFile, project, rickshaw, write } from "./helpers.mjs";

const FILE = "docs/items/GH-1.md";

function setUp(t, item = {}) {
  const root = project(t);
  const fake = fakeTracker();
  fake.seed({ title: "Fix the link", body: "Broken.", ...item });
  const context = () => ({ git: Git.open(root), config: loadConfig(root), tracker: fake.tracker, mergedPullRequest: () => [] });
  return { root, ...fake, context };
}

/** Starts GH-1 and commits a finished item file. */
function finished(t) {
  const setup = setUp(t);
  start(["1"], setup.context());
  const file = path.join(setup.root, FILE);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nFixed.\n"));
  commit(setup.root, "GH-1 fix the link");
  return setup;
}

const branches = (root) => git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");

test("start claims the item and gives it a branch and a file", (t) => {
  const { root, tracker, context } = setUp(t);
  start(["1"], context());
  const item = tracker.get("GH-1");
  assert.deepEqual([item.status, item.assignees], ["Doing", ["ben"]]);
  assert.equal(git(root, "branch", "--show-current"), "GH-1-fix-the-link");
  assert.match(fs.readFileSync(path.join(root, FILE), "utf8"), /## Scope\n\nBroken\./);
});

test("start refuses items that are not free, and changes nothing", (t) => {
  for (const [item, reason] of [
    [{ assignees: ["ana"] }, /assigned to ana/],
    [{ status: "Doing", assignees: ["ben"] }, /--resume/],
    [{ status: "Decide" }, /is Decide/],
    [{ status: null }, /not on the board/],
    [{ open: false }, /closed/],
  ]) {
    const { root, tracker, context } = setUp(t, item);
    const before = tracker.get("GH-1");
    assert.throws(() => start(["1"], context()), reason);
    assert.deepEqual(tracker.get("GH-1"), before);
    assert.deepEqual(branches(root), ["main"]);
  }
});

test("start refuses a checkout that another session may be using", (t) => {
  const { root, tracker, context } = setUp(t);
  write(root, "half.txt", "half");
  assert.throws(() => start(["1"], context()), /uncommitted/);
  assert.equal(tracker.get("GH-1").status, "Todo");
});

test("when two people claim at once, the later look gives way and cleans up", (t) => {
  const { root, tracker, rival, context } = setUp(t);
  const claim = tracker.claim;
  tracker.claim = (id) => (claim(id), rival(id, "ana"));
  assert.throws(() => start(["1"], context()), /ana claimed GH-1/);
  assert.deepEqual(tracker.get("GH-1").assignees, ["ana"]);
  assert.deepEqual(branches(root), ["main"]);
  assert.equal(git(root, "branch", "--show-current"), "main");
});

test("start warns when main is ahead of origin, and refuses when it is behind", (t) => {
  const { root, tracker, context } = setUp(t);
  const origin = path.join(path.dirname(root), "origin.git");
  git(root, "clone", "-q", "--bare", root, origin);
  git(root, "remote", "add", "origin", origin);
  write(root, "new.txt", "new");
  commit(root, "newer");
  const notes = t.mock.method(process.stderr, "write", () => true);
  start(["1"], context());
  assert.match(notes.mock.calls.map((call) => call.arguments[0]).join(""), /1 commit\(s\) that are not on origin/);
  notes.mock.restore();
  fs.rmSync(path.join(root, "docs"), { recursive: true });
  git(root, "switch", "-q", "main");
  git(root, "branch", "-D", "GH-1-fix-the-link");
  tracker.setStatus("GH-1", "Todo");
  git(root, "push", "-q", "origin", "main");
  git(root, "reset", "-q", "--hard", "HEAD~1");
  assert.throws(() => start(["1"], context()), /behind origin/);
});

/** A project whose origin has a newer main than the local one. `where` says which checkout has main: "here", "elsewhere", "gone" or "nowhere". */
function behindOrigin(t, where, files = {}) {
  const setup = setUp(t);
  const { root, tracker, context } = setup;
  const base = path.dirname(root);
  const origin = path.join(base, "origin.git");
  git(root, "clone", "-q", "--bare", root, origin);
  git(root, "remote", "add", "origin", origin);
  const colleague = path.join(base, "colleague");
  git(base, "clone", "-q", "-b", "main", origin, colleague);
  for (const [file, text] of Object.entries({ "new.txt": "new", ...files })) write(colleague, file, text);
  commit(colleague, "someone else's work");
  git(colleague, "push", "-q", "origin", "main");
  const tree = path.join(base, "main tree");
  if (where !== "here") git(root, "switch", "-q", "-c", "other");
  if (where === "elsewhere" || where === "gone") git(root, "worktree", "add", "-q", tree, "main");
  if (where === "gone") fs.rmSync(tree, { recursive: true, force: true });
  const main = () => git(root, "rev-parse", "main");
  /** Runs start, checks that it refused and changed nothing, and returns its message. */
  const refused = () => {
    const state = () => [git(root, "for-each-ref", "refs/heads"), git(root, "branch", "--show-current"), git(root, "status", "--porcelain", "--ignored"), git(root, "worktree", "list"), tracker.get("GH-1")];
    const before = state();
    let message;
    assert.throws(() => start(["1"], context()), (error) => ((message = error.message), true));
    assert.deepEqual(state(), before);
    assert.doesNotMatch(message, /&&|git pull/);
    return message;
  };
  return { ...setup, tree, main, refused, after: git(origin, "rev-parse", "main") };
}

const PLACES = ["here", "elsewhere", "gone", "nowhere"];
const ignore = (root, name) => fs.appendFileSync(path.join(root, ".git/info/exclude"), `${name}\n`);

test("what start suggests for a main branch that is behind works wherever main is checked out", (t) => {
  for (const where of PLACES) {
    const { root, tree, after, main, refused, context } = behindOrigin(t, where);
    const message = refused();
    assert.match(message, /"main" is behind origin/);
    assert.equal(message.includes("another session may be using it"), where === "elsewhere", message);
    assert.equal(message.includes("is not there"), where === "gone", message);
    follow(root, message);
    assert.equal(main(), after, where);
    if (where === "elsewhere") assert.equal(git(tree, "status", "--porcelain"), "");
    start(["1"], context());
    assert.equal(git(root, "branch", "--show-current"), "GH-1-fix-the-link");
  }
});

test("what start suggests never replaces a file that git ignores", (t) => {
  for (const where of PLACES) {
    const { root, tree, after, main, refused } = behindOrigin(t, where, { "secret.env": "from origin" });
    ignore(root, "secret.env");
    const mine = where === "elsewhere" ? tree : root;
    write(mine, "secret.env", "mine");
    const before = main();
    const message = refused();
    const isInTheWay = where === "here" || where === "elsewhere";
    if (isInTheWay) assert.throws(() => follow(root, message), /secret\.env/);
    else follow(root, message);
    assert.equal(main(), isInTheWay ? before : after, where);
    assert.equal(fs.readFileSync(path.join(mine, "secret.env"), "utf8"), "mine", where);
  }
});

test("what start suggests never replaces untracked or changed files in the worktree that has main", (t) => {
  for (const name of ["new.txt", "check.mjs"]) {
    const { root, tree, main, refused } = behindOrigin(t, "elsewhere", { "check.mjs": "from origin" });
    write(tree, name, "mine");
    // Someone's own setting must not turn this into a stash.
    git(root, "config", "merge.autoStash", "true");
    const before = main();
    assert.throws(() => follow(root, refused()), new RegExp(name.replace(".", "\\.")));
    assert.equal(main(), before);
    assert.equal(fs.readFileSync(path.join(tree, name), "utf8"), "mine");
    assert.equal(git(root, "stash", "list"), "");
  }
});

test("what start suggests leaves the current branch alone when an empty folder is left of main's worktree", (t) => {
  const { root, after, main, refused } = behindOrigin(t, "nowhere");
  const other = git(root, "rev-parse", "other");
  // Inside this checkout, so that git run in the empty folder would find this checkout instead.
  const tree = path.join(root, "trees", "main");
  git(root, "worktree", "add", "-q", tree, "main");
  fs.rmSync(tree, { recursive: true, force: true });
  fs.mkdirSync(tree, { recursive: true });
  follow(root, refused());
  assert.equal(git(root, "rev-parse", "other"), other);
  assert.equal(main(), after);
});

test("what start suggests works in a submodule", (t) => {
  const { root, after, context } = behindOrigin(t, "here");
  const base = path.dirname(root);
  const outer = path.join(base, "outer");
  git(base, "init", "-q", "-b", "main", outer);
  git(outer, "-c", "protocol.file.allow=always", "submodule", "--quiet", "add", path.join(base, "origin.git"), "sub");
  const sub = path.join(outer, "sub");
  git(sub, "reset", "-q", "--hard", "HEAD~1");
  let message;
  assert.throws(() => start(["1"], { ...context(), git: Git.open(sub) }), (error) => ((message = error.message), true));
  assert.doesNotMatch(message, /is not there/);
  follow(sub, message);
  assert.equal(git(sub, "rev-parse", "main"), after);
  assert.equal(git(sub, "status", "--porcelain"), "");
});

test("start says what to do when another worktree is in the middle of something with main", (t) => {
  const { root, tree, after, main, refused } = behindOrigin(t, "elsewhere");
  git(tree, "bisect", "start");
  git(tree, "switch", "-q", "--detach");
  const message = refused();
  assert.match(message, /in use[\s\S]*finish/);
  const before = main();
  assert.throws(() => follow(root, message), /refusing to fetch/);
  assert.equal(main(), before);
  git(tree, "bisect", "reset");
  follow(root, refused());
  assert.equal(main(), after);
});

test("start says how to combine a main branch that has commits of its own with origin's", (t) => {
  for (const where of PLACES) {
    const { root, tree, after, main, refused } = behindOrigin(t, where);
    const other = git(root, "commit-tree", "main^{tree}", "-p", "main", "-m", "not on origin");
    if (where === "here") git(root, "reset", "-q", "--hard", other);
    else if (where === "elsewhere") git(tree, "reset", "-q", "--hard", other);
    else git(root, "update-ref", "refs/heads/main", other);
    const message = refused();
    assert.match(message, /1 commit\(s\) that are not on origin, and origin has others[\s\S]*copy files that git ignores/);
    follow(root, message);
    for (const commit of [other, after]) git(root, "merge-base", "--is-ancestor", commit, "main");
  }
});

test("start never replaces an ignored file", (t) => {
  const { root, tracker, context } = setUp(t);
  git(root, "branch", "other");
  write(root, "secret.env", "theirs");
  commit(root, "a file that others ignore");
  git(root, "switch", "-q", "other");
  keepsIgnoredFile(root, tracker, () => start(["1"], context()));
  assert.equal(git(root, "branch", "--show-current"), "GH-1-fix-the-link");
  assert.equal(tracker.get("GH-1").status, "Doing");
});

test("start --resume never replaces an ignored file, whether the branch is here or on origin", (t) => {
  for (const isHere of [true, false]) {
    const { root, tracker, context } = finished(t);
    write(root, "secret.env", "theirs");
    commit(root, "a file that others ignore");
    const origin = path.join(path.dirname(root), "origin.git");
    git(root, "clone", "-q", "--bare", root, origin);
    git(root, "remote", "add", "origin", origin);
    git(root, "fetch", "-q", "origin");
    git(root, "switch", "-q", "main");
    if (!isHere) git(root, "branch", "-q", "-D", "GH-1-fix-the-link");
    keepsIgnoredFile(root, tracker, () => start(["1", "--resume"], context()));
    assert.equal(git(root, "branch", "--show-current"), "GH-1-fix-the-link");
  }
});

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

test("a project's hook that fails after a switch is reported, and does not stop start, --resume or finish", (t) => {
  const { root, tracker, context } = setUp(t);
  const hook = path.join(root, ".git/hooks/post-checkout");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, "#!/bin/sh\necho hook broke >&2\nexit 1\n", { mode: 0o755 });
  const branch = "GH-1-fix-the-link";
  const reports = (command, at) => {
    const mock = t.mock.method(process.stderr, "write", () => true);
    command();
    const said = mock.mock.calls.map((call) => call.arguments[0]).join("");
    mock.mock.restore();
    assert.match(said, /switched to [\s\S]*hook broke/);
    assert.equal(git(root, "branch", "--show-current"), at);
  };
  reports(() => start(["1"], context()), branch);
  assert.equal(tracker.get("GH-1").status, "Doing");
  const file = path.join(root, FILE);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nFixed.\n"));
  commit(root, "GH-1 fix the link");
  git(root, "-c", "core.hooksPath=none", "switch", "-q", "main");
  reports(() => start(["1", "--resume"], context()), branch);
  git(root, "update-ref", "refs/heads/main", branch);
  reports(() => finish(["1"], context()), "main");
  assert.deepEqual(branches(root), ["main"]);
});

test("start says so when it cannot switch back after a failed claim", (t) => {
  const { root, tracker, context } = setUp(t);
  git(root, "switch", "-q", "-c", "other");
  write(root, "secret.env", "theirs");
  commit(root, "a file that others ignore");
  fs.appendFileSync(path.join(root, ".git/info/exclude"), "secret.env\n");
  // Something else, such as a running server, makes the file again in the meantime.
  tracker.claim = () => {
    write(root, "secret.env", "mine");
    throw new Error("no connection");
  };
  const mock = t.mock.method(process.stderr, "write", () => true);
  assert.throws(() => start(["1"], context()), /no connection/);
  const said = mock.mock.calls.map((call) => call.arguments[0]).join("");
  mock.mock.restore();
  assert.equal(fs.readFileSync(path.join(root, "secret.env"), "utf8"), "mine");
  assert.match(said, /still on GH-1-fix-the-link[\s\S]*secret\.env/);
  fs.rmSync(path.join(root, "secret.env"));
  follow(root, said);
  assert.equal(git(root, "branch", "--show-current"), "other");
  assert.deepEqual(branches(root), ["main", "other"]);
});

test("an item in progress continues from origin on another machine", (t) => {
  const { root, context, tracker, rival } = finished(t);
  const origin = path.join(path.dirname(root), "origin.git");
  git(root, "clone", "-q", "--bare", root, origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "switch", "-q", "main");
  git(root, "branch", "-D", "GH-1-fix-the-link");
  start(["1", "--resume"], context());
  assert.equal(git(root, "branch", "--show-current"), "GH-1-fix-the-link");
  tracker.release("GH-1");
  rival("GH-1", "ana");
  assert.throws(() => start(["1", "--resume"], context()), /assigned to ana/);
});

test("move accepts only known statuses", (t) => {
  const { tracker, context } = setUp(t);
  move(["1", "in", "review"], context());
  assert.equal(tracker.get("GH-1").status, "In Review");
  assert.throws(() => move(["1", "Done"], context()), /not a status/);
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

/** GH-1, merged on origin by a pull request that also brought `files`. The local main branch does not know yet. */
function mergedOnOrigin(t, files = { "new.txt": "new" }) {
  const setup = finished(t);
  const { root } = setup;
  const branch = git(root, "branch", "--show-current");
  const base = path.dirname(root);
  const origin = path.join(base, "origin.git");
  git(root, "clone", "-q", "--bare", root, origin);
  git(root, "remote", "add", "origin", origin);
  git(origin, "symbolic-ref", "HEAD", "refs/heads/main");
  const colleague = path.join(base, "colleague");
  git(base, "clone", "-q", "-b", "main", origin, colleague);
  git(colleague, "merge", "-q", "--no-ff", "-m", "merge", `origin/${branch}`);
  for (const [file, text] of Object.entries(files)) write(colleague, file, text);
  git(colleague, "add", "-A", "-f");
  git(colleague, "commit", "-q", "--allow-empty", "-m", "someone else's work");
  git(colleague, "push", "-q", "origin", "main", `:${branch}`);
  const before = git(root, "rev-parse", "main");
  const after = git(origin, "rev-parse", "main");
  const main = () => git(root, "rev-parse", "main");
  /** Runs finish, checks that everything but main was dealt with, and returns its messages. */
  const finishIt = () => {
    // Its branch on origin is gone, as after a merge on GitHub; the new commits are left for finish to fetch.
    git(root, "update-ref", "-d", `refs/remotes/origin/${branch}`);
    const mock = t.mock.method(process.stderr, "write", () => true);
    try {
      finish(["1"], setup.context());
      return mock.mock.calls.map((call) => call.arguments[0]).join("");
    } finally {
      mock.mock.restore();
      assert.equal(setup.tracker.get("GH-1").status, "Merged");
      assert.ok(!branches(root).includes(branch));
    }
  };
  return { ...setup, branch, origin, before, after, main, finishIt };
}

/** Runs the commands that a message suggests, as the person would. */
function follow(root, message) {
  const commands = message.split("\n").filter((line) => line.startsWith("  git "));
  assert.ok(commands.length > 0, message);
  for (const line of commands) git(root, ...line.trim().match(/"[^"]*"|\S+/g).slice(1).map((word) => word.replaceAll('"', "")));
}

test("finish brings main up to origin, so that the next item can start", (t) => {
  const { root, context, seed, after, main, finishIt } = mergedOnOrigin(t);
  assert.equal(finishIt(), "");
  assert.equal(main(), after);
  assert.equal(git(root, "status", "--porcelain"), "");
  assert.equal(fs.readFileSync(path.join(root, "new.txt"), "utf8"), "new");
  seed({ title: "Next" });
  start(["2"], context());
  assert.equal(git(root, "branch", "--show-current"), "GH-2-next");
});

test("finish updates main from a checkout that is on another branch", (t) => {
  const { root, before, after, main, finishIt } = mergedOnOrigin(t);
  git(root, "switch", "-q", "-c", "other", "main");
  assert.equal(finishIt(), "");
  assert.equal(main(), after);
  assert.equal(git(root, "branch", "--show-current"), "other");
  assert.equal(git(root, "rev-parse", "HEAD"), before);
  assert.equal(git(root, "status", "--porcelain"), "");
});

test("finish leaves a main branch with commits of its own alone", (t) => {
  const { root, branch, after, main, finishIt } = mergedOnOrigin(t);
  git(root, "switch", "-q", "main");
  write(root, "own.txt", "own");
  commit(root, "not on origin");
  git(root, "switch", "-q", branch);
  const own = main();
  const message = finishIt();
  assert.match(message, /1 commit\(s\) that are not on origin[\s\S]*copy files that git ignores/);
  assert.equal(main(), own);
  follow(root, message);
  for (const commit of [own, after]) git(root, "merge-base", "--is-ancestor", commit, "main");
});

test("what finish suggests for a main branch with commits of its own works when it is checked out elsewhere", (t) => {
  const { root, after, main, finishIt } = mergedOnOrigin(t);
  git(root, "switch", "-q", "-c", "other", "main");
  const tree = path.join(path.dirname(root), "main tree");
  git(root, "worktree", "add", "-q", tree, "main");
  write(tree, "own.txt", "own");
  commit(tree, "not on origin");
  const own = main();
  const message = finishIt();
  assert.equal(main(), own);
  follow(root, message);
  for (const commit of [own, after]) git(root, "merge-base", "--is-ancestor", commit, "main");
});

test("finish says nothing when main is only ahead of origin", (t) => {
  const { root, branch, main, finishIt } = mergedOnOrigin(t);
  git(root, "fetch", "-q", "origin");
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--ff-only", "origin/main");
  write(root, "own.txt", "own");
  commit(root, "not on origin");
  git(root, "switch", "-q", branch);
  const own = main();
  assert.equal(finishIt(), "");
  assert.equal(main(), own);
});

test("finish does not touch a main branch that is checked out in another worktree", (t) => {
  const { root, before, after, main, finishIt } = mergedOnOrigin(t);
  git(root, "switch", "-q", "-c", "other", "main");
  const tree = path.join(path.dirname(root), "main tree");
  git(root, "worktree", "add", "-q", tree, "main");
  const message = finishIt();
  assert.equal(main(), before);
  assert.equal(git(tree, "status", "--porcelain"), "");
  assert.equal(fs.existsSync(path.join(tree, "new.txt")), false);
  follow(root, message);
  assert.equal(main(), after);
  assert.equal(git(tree, "status", "--porcelain"), "");
});

test("finish says what to do when the folder that has main is gone", (t) => {
  const { root, before, after, main, finishIt } = mergedOnOrigin(t);
  git(root, "switch", "-q", "-c", "other", "main");
  const tree = path.join(path.dirname(root), "deleted");
  git(root, "worktree", "add", "-q", tree, "main");
  fs.rmSync(tree, { recursive: true, force: true });
  const message = finishIt();
  assert.match(message, /is not there/);
  assert.equal(main(), before);
  follow(root, message);
  assert.equal(main(), after);
});

test("what finish suggests from another branch never touches that branch or an ignored file", (t) => {
  for (const [state, isGone] of [["behind", false], ["behind", true], ["diverged", false], ["diverged", true]]) {
    const { root, origin, after, main, finishIt } = mergedOnOrigin(t, { "secret.env": "from origin" });
    const isDiverged = state === "diverged";
    if (isDiverged) {
      git(root, "switch", "-q", "main");
      write(root, "own.txt", "own");
      commit(root, "not on origin");
    }
    const own = main();
    git(root, "switch", "-q", "-c", "other", "main");
    fs.appendFileSync(path.join(root, ".git/info/exclude"), "secret.env\n");
    write(root, "secret.env", "mine");
    const other = git(root, "rev-parse", "other");
    if (isGone) {
      const tree = path.join(path.dirname(root), "deleted");
      git(root, "worktree", "add", "-q", tree, "main");
      fs.rmSync(tree, { recursive: true, force: true });
    }
    git(root, "fetch", "-q", "origin");
    fs.renameSync(origin, `${origin}.away`);
    const message = finishIt();
    fs.renameSync(`${origin}.away`, origin);

    // What the message warns about: a real merge replaces ignored files.
    if (isDiverged) fs.renameSync(path.join(root, "secret.env"), path.join(root, "..", "safe.env"));
    follow(root, message);
    for (const commit of [own, after]) git(root, "merge-base", "--is-ancestor", commit, "main");
    assert.equal(git(root, "rev-parse", "other"), other);
    if (!isDiverged) assert.equal(fs.readFileSync(path.join(root, "secret.env"), "utf8"), "mine");
  }
});

test("finish leaves main alone while another worktree is in the middle of something with it", (t) => {
  const { root, before, after, main, finishIt } = mergedOnOrigin(t);
  git(root, "switch", "-q", "-c", "other", "main");
  const tree = path.join(path.dirname(root), "busy");
  git(root, "worktree", "add", "-q", tree, "main");
  // A bisect leaves the checkout on no branch, but goes back to main at the end.
  git(tree, "bisect", "start");
  git(tree, "switch", "-q", "--detach");
  const message = finishIt();
  assert.match(message, /could not be updated[\s\S]*in the checkout that has main/);
  assert.equal(main(), before);
  git(tree, "bisect", "reset");
  assert.equal(git(tree, "branch", "--show-current"), "main");
  follow(tree, message);
  assert.equal(main(), after);
});

test("finish keeps files that are in the way of updating main", (t) => {
  for (const [name, prepare] of [
    ["check.mjs", () => {}],
    ["new.txt", () => {}],
    ["secret.env", (root) => fs.appendFileSync(path.join(root, ".git/info/exclude"), "secret.env\n")],
  ]) {
    const { root, before, after, main, finishIt } = mergedOnOrigin(t, { [name]: "from origin" });
    prepare(root);
    write(root, name, "mine");
    // Someone's own setting must not turn this into a stash.
    git(root, "config", "merge.autoStash", "true");
    const message = finishIt();
    assert.ok(message.includes(name) && message.includes("do not commit it on main"), message);
    assert.equal(main(), before);
    assert.equal(fs.readFileSync(path.join(root, name), "utf8"), "mine");
    assert.equal(git(root, "stash", "list"), "");
    fs.renameSync(path.join(root, name), path.join(root, "moved.away"));
    if (name === "check.mjs") git(root, "restore", name);
    follow(root, message);
    assert.equal(main(), after);
  }
});

test("finish updates main and keeps changes that are not in the way", (t) => {
  const { root, after, main, finishIt } = mergedOnOrigin(t);
  write(root, "check.mjs", "mine");
  write(root, "note.txt", "mine");
  assert.equal(finishIt(), "");
  assert.equal(main(), after);
  for (const name of ["check.mjs", "note.txt"]) assert.equal(fs.readFileSync(path.join(root, name), "utf8"), "mine");
});

test("finish says that main may be behind when origin cannot be reached", (t) => {
  const { root, origin, after, main, finishIt } = mergedOnOrigin(t);
  git(root, "fetch", "-q", "origin");
  git(root, "config", "branch.main.mergeOptions", "--squash");
  fs.renameSync(origin, `${origin}.away`);
  const message = finishIt();
  assert.match(message, /may still be behind origin/);
  assert.equal(main(), after);
  git(root, "config", "--unset", "branch.main.mergeOptions");

  fs.renameSync(`${origin}.away`, origin);
  const later = git(origin, "commit-tree", "main^{tree}", "-p", "main", "-m", "later");
  git(origin, "update-ref", "refs/heads/main", later);
  follow(root, message);
  assert.equal(main(), later);
});

test("finish prints nothing about main in a project without a remote", (t) => {
  const { root, context } = finished(t);
  const branch = git(root, "branch", "--show-current");
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--ff-only", branch);
  const before = git(root, "rev-parse", "main");
  const notes = t.mock.method(process.stderr, "write", () => true);
  assert.equal(printed(t, () => finish(["1"], context())), "GH-1 is merged and cleaned up.\n");
  assert.equal(notes.mock.callCount(), 0);
  assert.equal(git(root, "rev-parse", "main"), before);
});

/** What a command prints. */
function printed(t, action) {
  const mock = t.mock.method(process.stdout, "write", () => true);
  try {
    action();
    return mock.mock.calls.map((call) => call.arguments[0]).join("");
  } finally {
    mock.mock.restore();
  }
}

test("add creates an item from a file, and refuses what a reader could not use", (t) => {
  const { root, tracker, context } = setUp(t);
  const file = path.join(root, "text.md");
  fs.writeFileSync(file, "It breaks.\n");
  assert.match(printed(t, () => add(["Second", file], context())), /GH-2 is now Todo/);
  assert.match(printed(t, () => add(["Which one?", file, "--status", "decide"], context())), /GH-3 is now Decide/);
  assert.equal(tracker.get("GH-2").body, "It breaks.\n");
  fs.writeFileSync(file, " \n");
  assert.throws(() => add(["Third", file], context()), /empty/);
  assert.throws(() => add(["Third", "no-such-file"], context()), /Cannot read/);
  assert.throws(() => add(["Third"], context()), /title and a file/);
  assert.throws(() => add(["Third", file, "--status", "Live"], context()), /Todo or Decide/);
  assert.equal(tracker.list().length, 3);
});

test("items --all shows every status and what is not on the board, and show prints one item", (t) => {
  const { seed, context } = setUp(t, { assignees: ["ana"] });
  seed({ title: "Old", status: "Live", open: false });
  seed({ title: "Loose", status: null });
  const out = printed(t, () => items(["--all"], context()));
  assert.equal(out, "Todo:\n  GH-1  Fix the link (ana)\n\nLive:\n  GH-2  Old\n\nNot on the board:\n  GH-3  Loose\n");
  assert.match(printed(t, () => show(["1"], context())), /GH-1 {2}Fix the link\nStatus: Todo\nAssigned to: ana\nhttps:.*\n\nBroken\./);
});

test("release finds the items a commit contains, and changes them only with --yes", (t) => {
  const { root, tracker, seed, context } = setUp(t, { status: "Merged" });
  seed({ title: "Later", status: "Merged" });
  seed({ title: "Old way", status: "Merged" });
  seed({ title: "Staged before", status: "Staged" });
  seed({ title: "Not finished", status: "In Review" });
  seed({ title: "Next", status: "Todo" });
  const done = (number) => write(root, `docs/items/GH-${number}.md`, "## Outcome\n\nFixed.\n");
  for (const number of [1, 4, 5]) done(number);
  write(root, "docs/items/GH-3.md", "## Outcome\n");
  commit(root, "first");
  const deployed = git(root, "rev-parse", "HEAD");
  done(2);
  commit(root, "second");

  const statuses = () => tracker.list().map((item) => item.status).join(" ");
  const before = statuses();
  const plan = printed(t, () => assert.equal(release(["staged", deployed], context()), undefined, "the result would become the exit code"));
  assert.match(plan, /would become Staged:\n {2}GH-1 .*\n\nMerged later.*\n {2}GH-2 .*\n\nCannot tell.*\n {2}GH-3 .*\n\nIn it, but still In Review.*\n {2}GH-5 .*\n\nNothing has been changed/);
  assert.equal(statuses(), before);

  printed(t, () => release(["Staged", deployed, "--yes"], context()));
  assert.equal(statuses(), "Staged Merged Merged Staged In Review Todo");
  printed(t, () => release(["Live", deployed, "--yes"], context()));
  assert.equal(statuses(), "Live Merged Merged Live In Review Todo");
  assert.equal(tracker.get("GH-1").open, false);
  assert.match(printed(t, () => release(["Live", deployed, "--yes"], context())), /No item in/);

  assert.throws(() => release(["Merged", deployed], context()), /Name the status/);
  assert.throws(() => release(["Live"], context()), /Name the status/);
  assert.throws(() => release(["Live", "nothing"], context()), /no commit/);
  const shared = context();
  shared.config.tracker.columns = { Merged: "Staged" };
  assert.throws(() => release(["Staged", deployed], shared), /same column/);
});
