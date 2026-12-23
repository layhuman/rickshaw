import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { finish, start } from "../lib/lifecycle.mjs";
import { commit, git, write } from "./helpers.mjs";
import { branches, finished, follow, printed } from "./lifecycle-setup.mjs";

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
