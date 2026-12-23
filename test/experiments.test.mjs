import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../lib/config.mjs";
import { Git } from "../lib/git.mjs";
import { finish, start } from "../lib/lifecycle.mjs";
import { fakeTracker } from "./fake-tracker.mjs";
import { commit, git, keepsIgnoredFile, project, rickshaw, write } from "./helpers.mjs";

const FILE = "docs/items/GH-1.md";
const has = (root, ref) => git(root, "for-each-ref", "--format=x", ref) !== "";

/** A project with an experiment that has one commit. */
function setUp(t, { remote = false } = {}) {
  const root = project(t);
  if (remote) {
    const origin = path.join(root, "../origin.git");
    git(root, "init", "-q", "--bare", "-b", "main", origin);
    git(root, "remote", "add", "origin", origin);
    git(root, "push", "-q", "-u", "origin", "main");
  }
  const result = rickshaw(root, "try", "PDF reader");
  assert.equal(result.code, 0, result.err);
  const tree = path.join(root, "../shop-worktrees/try-pdf-reader");
  write(tree, "reader.txt", "works");
  commit(tree, "it reads");
  const fake = fakeTracker();
  fake.seed({ title: "Read PDFs" });
  const context = () => ({ git: Git.open(root), config: loadConfig(root), tracker: fake.tracker, mergedPullRequest: () => [] });
  return { root, tree, tracker: fake.tracker, context };
}

/** Finishes GH-1 on its branch and merges it into main. */
function merge(root) {
  const file = path.join(root, FILE);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nReads PDFs.\n"));
  commit(root, "GH-1 read PDFs");
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "merge", "GH-1-read-pdfs");
}

test("try opens an experiment beside the project, finds it again, and lists it", (t) => {
  const { root, tree } = setUp(t);
  assert.equal(git(tree, "branch", "--show-current"), "try/pdf-reader");
  assert.equal(git(root, "branch", "--show-current"), "main");
  assert.match(rickshaw(root, "try", "try/pdf-reader").out, /^try\/pdf-reader is in .*try-pdf-reader/);
  assert.match(rickshaw(root, "try").out, /^pdf-reader {2}last commit .*, here\n$/);
  git(root, "worktree", "remove", tree);
  assert.match(rickshaw(root, "try", "pdf-reader").out, /^Continuing/);
  assert.ok(fs.existsSync(path.join(tree, "reader.txt")));
  assert.match(rickshaw(root, "try", "!!").err, /cannot be used as a name/);
});

test("a teammate can join a pushed experiment", (t) => {
  const { root, tree } = setUp(t, { remote: true });
  git(tree, "push", "-q", "origin", "try/pdf-reader");
  const other = path.join(root, "../other/shop");
  git(root, "clone", "-q", path.join(root, "../origin.git"), other);
  assert.match(rickshaw(other, "try").out, /pdf-reader .*, on origin\n/);
  assert.match(rickshaw(other, "try", "pdf-reader").out, /^Continuing/);
  assert.ok(fs.existsSync(path.join(other, "../shop-worktrees/try-pdf-reader/reader.txt")));
});

test("an item started from an experiment has its work, and finish removes both", (t) => {
  const { root, tree, context } = setUp(t);
  write(root, "news.txt", "new on main");
  commit(root, "main goes on");
  start(["1", "--from", "pdf-reader"], context());
  assert.ok(fs.existsSync(path.join(root, "reader.txt")));
  assert.match(fs.readFileSync(path.join(root, FILE), "utf8"), /\nfrom: try\/pdf-reader\n/);
  merge(root);
  finish(["1"], context());
  assert.equal(git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads"), "main");
  assert.ok(!fs.existsSync(tree));
});

test("start --from never replaces an ignored file", (t) => {
  const { root, tree, tracker, context } = setUp(t);
  write(tree, "secret.env", "theirs");
  commit(tree, "a file that others ignore");
  keepsIgnoredFile(root, tracker, () => start(["1", "--from", "pdf-reader"], context()));
  assert.ok(fs.existsSync(path.join(root, "reader.txt")));
});

test("finish keeps an experiment that went on, committed or not", (t) => {
  for (const save of [true, false]) {
    const { root, tree, tracker, context } = setUp(t);
    start(["1", "--from", "pdf-reader"], context());
    write(tree, "more.txt", "more");
    if (save) commit(tree, "more");
    merge(root);
    finish(["1"], context());
    assert.equal(tracker.get("GH-1").status, "Merged");
    assert.ok(has(root, "refs/heads/try/pdf-reader"));
    assert.ok(fs.existsSync(path.join(tree, "more.txt")));
  }
});

test("finish --delete-remote also removes the experiment on origin, unless it went on there", (t) => {
  for (const wentOn of [false, true]) {
    const { root, tree, context } = setUp(t, { remote: true });
    git(tree, "push", "-q", "origin", "try/pdf-reader");
    start(["1", "--from", "pdf-reader"], context());
    if (wentOn) {
      write(tree, "more.txt", "more");
      commit(tree, "more");
      git(tree, "push", "-q", "origin", "try/pdf-reader");
    }
    merge(root);
    finish(["1", "--delete-remote"], context());
    assert.equal(has(path.join(root, "../origin.git"), "refs/heads/try/pdf-reader"), wentOn);
  }
});

test("start --from refuses when work would be left out, and claims nothing", (t) => {
  const { root, tree, tracker, context } = setUp(t, { remote: true });
  const refuses = (from, reason) => {
    assert.throws(() => start(["1", "--from", from], context()), reason);
    assert.equal(tracker.get("GH-1").status, "Todo");
    assert.equal(git(root, "branch", "--show-current"), "main");
  };
  refuses("nothing", /no experiment "try\/nothing"/);
  write(tree, "half.txt", "half");
  refuses("pdf-reader", /uncommitted changes/);
  commit(tree, "half");
  git(tree, "push", "-q", "origin", "try/pdf-reader");
  git(tree, "reset", "-q", "--hard", "HEAD~1");
  refuses("pdf-reader", /on origin has commits that are not here/);
  rickshaw(root, "try", "empty");
  refuses("empty", /no commits of its own/);
  assert.throws(() => start(["1", "--resume", "--from", "pdf-reader"], context()), /--from is for starting/);
});
