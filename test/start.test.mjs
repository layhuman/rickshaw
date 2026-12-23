import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Git } from "../lib/git.mjs";
import { finish, start } from "../lib/lifecycle.mjs";
import { commit, git, keepsIgnoredFile, project, write } from "./helpers.mjs";
import { FILE, branches, finished, follow, setUp } from "./lifecycle-setup.mjs";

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
