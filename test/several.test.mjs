// Several items at once: each further one gets a worktree of its own.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Git } from "../lib/git.mjs";
import { start } from "../lib/lifecycle.mjs";
import { commit, git, planSecond, planned, rickshaw, rickshawWith, treeOf, write } from "./helpers.mjs";
import { FILE, branches, follow, printed, setUp } from "./lifecycle-setup.mjs";

const [FIRST, SECOND] = ["GH-1-fix-the-link", "GH-2-second"];

/** GH-1 is under way in the main checkout, with its item file not committed yet, and GH-2 is ready to start. */
function busy(t) {
  const setup = setUp(t);
  setup.seed({ title: "Second", body: "Two." });
  start(["1"], setup.context());
  const at = (cwd) => ({ ...setup.context(), git: Git.open(cwd) });
  return { ...setup, at, tree: treeOf(setup.root, "GH-2") };
}

/** Everything that must stay the same when a command refuses, or works on another item. */
const state = (root) => [git(root, "branch", "--show-current"), git(root, "status", "--porcelain"), git(root, "for-each-ref"), git(root, "worktree", "list")];

function setInstall(root, command) {
  const file = path.join(root, ".rickshaw/project.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), install: command }));
}

const INSTALL = (name) => `node -e "require('fs').writeFileSync('${name}', '')"`;

test("a second item gets its own worktree, and the first keeps its branch and its changes", (t) => {
  const { root, tree, tracker, context } = busy(t);
  write(root, "half.txt", "half");
  const out = printed(t, () => start(["2"], context()));
  assert.ok(out.includes(`in ${tree}`), out);
  assert.match(out, /This checkout stays on GH-1-fix-the-link/);
  assert.equal(git(root, "branch", "--show-current"), FIRST);
  assert.equal(fs.readFileSync(path.join(root, "half.txt"), "utf8"), "half");
  assert.ok(fs.existsSync(path.join(root, FILE)));
  assert.equal(git(tree, "branch", "--show-current"), SECOND);
  assert.match(fs.readFileSync(path.join(tree, "docs/items/GH-2.md"), "utf8"), /Two\./);
  assert.equal(fs.existsSync(path.join(tree, FILE)), false);
  assert.equal(git(tree, "rev-parse", "HEAD"), git(root, "rev-parse", "main"), "it starts from main, not from the first item");
  assert.deepEqual([tracker.get("GH-2").status, tracker.get("GH-2").assignees], ["Doing", ["ben"]]);
});

test("from a worktree of Rickshaw, or a part's branch, start leaves the checkout alone too", (t) => {
  const { root, tree, seed, context, at } = busy(t);
  seed({ title: "Third" });
  seed({ title: "Fourth" });
  start(["2"], context());
  start(["3"], at(tree));
  assert.equal(git(tree, "branch", "--show-current"), SECOND);
  assert.equal(git(treeOf(root, "GH-3"), "branch", "--show-current"), "GH-3-third");
  const other = path.join(path.dirname(root), "elsewhere");
  git(root, "worktree", "add", "-q", "-b", "GH-1-p1", other);
  start(["4"], at(other));
  assert.equal(git(other, "branch", "--show-current"), "GH-1-p1");
  // An experiment's branch is no item's, but its folder is one that Rickshaw made.
  const experiment = treeOf(root, "try-idea");
  git(root, "worktree", "add", "-q", "-b", "try/idea", experiment, "main");
  seed({ title: "Fifth" });
  start(["5"], at(experiment));
  assert.equal(git(experiment, "branch", "--show-current"), "try/idea");
});

test("a failed claim leaves no worktree and no branch of the second item", (t) => {
  const { root, tree, tracker, rival, context } = busy(t);
  const before = state(root);
  const claim = tracker.claim;
  tracker.claim = (id) => (claim(id), rival(id, "ana"));
  assert.throws(() => start(["2"], context()), /ana claimed GH-2/);
  assert.deepEqual(state(root), before);
  assert.equal(fs.existsSync(tree), false);
});

test("a failed claim never deletes what something else put in the new worktree", (t) => {
  const { root, tree, tracker, context } = busy(t);
  tracker.claim = () => {
    write(tree, "mine.txt", "mine");
    throw new Error("no connection");
  };
  const mock = t.mock.method(process.stderr, "write", () => true);
  assert.throws(() => start(["2"], context()), /no connection/);
  const said = mock.mock.calls.map((call) => call.arguments[0]).join("");
  mock.mock.restore();
  assert.equal(fs.readFileSync(path.join(tree, "mine.txt"), "utf8"), "mine");
  follow(root, said);
  assert.deepEqual(branches(root), [FIRST, "main"]);
});

test("start refuses before the claim if the folder is taken, or was deleted by hand", (t) => {
  const { root, tree, tracker, context } = busy(t);
  write(tree, "notes.txt", "mine");
  const before = state(root);
  assert.throws(() => start(["2"], context()), /already exists[\s\S]*Nothing was changed/);
  assert.equal(fs.readFileSync(path.join(tree, "notes.txt"), "utf8"), "mine");
  assert.deepEqual(state(root), before);
  fs.rmSync(tree, { recursive: true });
  git(root, "worktree", "add", "-q", "--detach", tree, "main");
  fs.rmSync(tree, { recursive: true });
  let message;
  assert.throws(() => start(["2"], context()), (error) => ((message = error.message), true));
  assert.equal(tracker.get("GH-2").status, "Todo");
  follow(root, message);
  start(["2"], context());
  assert.equal(git(tree, "branch", "--show-current"), SECOND);
});

test("a worktree that git cannot make leaves no branch behind, and a failing hook of the project does not matter", (t) => {
  const { root, tree, tracker, context } = busy(t);
  const { git: real, ...rest } = context();
  const broken = Object.create(real, { run: { value: (args, options) => real.run(args[0] === "worktree" && args[1] === "add" ? ["worktree", "add", "-b", args[args.indexOf("-b") + 1], root, "main"] : args, options) } });
  assert.throws(() => start(["2"], { ...rest, git: broken }), /could not get a worktree/);
  assert.deepEqual(branches(root), [FIRST, "main"]);
  assert.equal(tracker.get("GH-2").status, "Todo");
  const hook = path.join(root, ".git/hooks/post-checkout");
  write(root, ".git/hooks/post-checkout", "#!/bin/sh\nexit 1\n");
  fs.chmodSync(hook, 0o755);
  const mock = t.mock.method(process.stderr, "write", () => true);
  start(["2"], context());
  mock.mock.restore();
  assert.equal(tracker.get("GH-2").status, "Doing");
  assert.ok(fs.existsSync(path.join(tree, "docs/items/GH-2.md")));
});

test("the new worktree is prepared with its own install command, and a failure keeps the item", (t) => {
  const { root, tree, tracker, context, seed } = busy(t);
  git(root, "stash", "-q", "-u");
  git(root, "switch", "-q", "main");
  setInstall(root, INSTALL("from-main"));
  commit(root, "install");
  git(root, "switch", "-q", FIRST);
  setInstall(root, INSTALL("from-first"));
  start(["2"], context());
  assert.ok(fs.existsSync(path.join(tree, "from-main")));
  assert.equal(fs.existsSync(path.join(tree, "from-first")), false);
  assert.equal(fs.existsSync(path.join(root, "from-main")), false, "this checkout is not prepared");

  git(root, "stash", "-q", "-u");
  git(root, "switch", "-q", "main");
  setInstall(root, 'node -e "process.exit(3)"');
  commit(root, "broken install");
  git(root, "switch", "-q", FIRST);
  seed({ title: "Third" });
  const third = treeOf(root, "GH-3");
  assert.throws(() => start(["3"], context()), (error) => error.message.includes(third) && /is yours[\s\S]*failed[\s\S]*process\.exit\(3\)/.test(error.message));
  assert.equal(tracker.get("GH-3").status, "Doing");
  assert.ok(fs.existsSync(path.join(third, "docs/items/GH-3.md")));
});

test("start --from gives the second item a worktree with the experiment's commits", (t) => {
  const { root, tree, context } = busy(t);
  const experiment = treeOf(root, "try-idea");
  git(root, "worktree", "add", "-q", "-b", "try/idea", experiment, "main");
  write(experiment, "idea.txt", "idea");
  commit(experiment, "idea");
  const out = printed(t, () => start(["2", "--from", "idea"], context()));
  assert.ok(fs.existsSync(path.join(tree, "idea.txt")));
  assert.ok(out.includes(`git -C "${tree}" diff main...HEAD`), out);
  assert.equal(git(root, "branch", "--show-current"), FIRST);
});

test("start --resume names the checkout that an item has, here or elsewhere, and switches nothing", (t) => {
  const { root, tree, context, at } = busy(t);
  start(["2"], context());
  const before = state(root);
  const second = printed(t, () => start(["2", "--resume"], context()));
  assert.ok(second.includes(`in ${tree}`), second);
  assert.match(second, /uncommitted changes in 1 file/);
  const first = printed(t, () => start(["1", "--resume"], context()));
  assert.match(first, /Continuing GH-1 on GH-1-fix-the-link\. Read/);
  assert.ok(printed(t, () => start(["1", "--resume"], at(tree))).includes(`in ${root}`));
  assert.deepEqual(state(root), before);
});

test("start --resume gives an item without a checkout one of its own while this one is taken", (t) => {
  const { root, tree, context, tracker } = busy(t);
  const origin = path.join(path.dirname(root), "origin.git");
  start(["2"], context());
  commit(tree, "plan");
  git(root, "clone", "-q", "--bare", root, origin);
  git(root, "remote", "add", "origin", origin);
  for (const isHere of [true, false]) {
    git(root, "worktree", "remove", tree);
    if (!isHere) git(root, "branch", "-q", "-D", SECOND);
    start(["2", "--resume"], context());
    assert.equal(git(tree, "branch", "--show-current"), SECOND);
    assert.equal(git(root, "branch", "--show-current"), FIRST);
  }
  // Deleted by hand.
  fs.rmSync(tree, { recursive: true });
  tracker.release("GH-2");
  let message;
  assert.throws(() => start(["2", "--resume"], context()), (error) => ((message = error.message), true));
  assert.match(message, /is not there/);
  assert.deepEqual(tracker.get("GH-2").assignees, []);
  follow(root, message);
  start(["2", "--resume"], context());
  assert.ok(fs.existsSync(path.join(tree, "docs/items/GH-2.md")));
});

test("start --resume does not touch a folder in which the item is being rebased", (t) => {
  const { tree, context } = busy(t);
  start(["2"], context());
  commit(tree, "plan");
  git(tree, "switch", "-q", "--detach");
  const head = git(tree, "rev-parse", "HEAD");
  assert.throws(() => start(["2", "--resume"], context()), /already exists[\s\S]*rebase/);
  assert.equal(git(tree, "rev-parse", "HEAD"), head);
});

test("a worktrees folder around the project does not make the main checkout a worktree of Rickshaw", (t) => {
  const { root, context } = setUp(t);
  const settings = context();
  start(["1"], { ...settings, config: { ...settings.config, worktreesDir: ".." } });
  assert.equal(git(root, "branch", "--show-current"), FIRST);
});

/** Two planned items, GH-24 in the main checkout and GH-25 in its own worktree. */
function pair(t, settings) {
  const root = planned(t, settings);
  planSecond(root);
  const tree = treeOf(root, "GH-25");
  git(root, "worktree", "add", "-q", tree, "GH-25-image");
  return { root, tree };
}

test("a part is prepared with the install command of its own item, whichever checkout the lead is in", (t) => {
  const { root, tree } = pair(t, { install: INSTALL("shared") });
  setInstall(tree, INSTALL("second"));
  commit(tree, "another install command");
  for (const [cwd, id, n, expected, other] of [[root, "25", "1", "second", "shared"], [tree, "24", "1", "shared", "second"]]) {
    const { code, err } = rickshaw(cwd, "part", id, n);
    assert.equal(code, 0, err);
    const made = treeOf(root, `GH-${id}-p${n}`);
    assert.ok(fs.existsSync(path.join(made, expected)));
    assert.equal(fs.existsSync(path.join(made, other)), false);
  }
  // A tool that makes its own worktree gets the command in its prompt, also when the part comes back.
  const prompt = rickshaw(root, "part", "25", "2", "--branch-only").out;
  assert.ok(prompt.includes(INSTALL("second")), prompt);
  const ready = git(root, "commit-tree", "GH-25-p2^{tree}", "-p", "GH-25-p2", "-m", "work");
  git(root, "branch", "ready/GH-25-p2", ready);
  write(root, "../findings.md", "Again.\n");
  const back = rickshaw(root, "return", "GH-25-p2", "../findings.md");
  assert.equal(back.code, 0, back.err);
  assert.ok(back.out.includes(INSTALL("second")), back.out);
});

test("parts of two items are built and merged side by side, and count together for the limit", (t) => {
  const { root, tree } = pair(t, { maxParts: 2 });
  for (const id of ["24", "25"]) assert.equal(rickshaw(root, "part", id, "1").code, 0);
  assert.match(rickshaw(tree, "part", "25", "2").err, /limit is 2[\s\S]*GH-24-p1, GH-25-p1/);
  for (const id of ["24", "25"]) {
    const part = treeOf(root, `GH-${id}-p1`);
    write(part, `${id}.txt`, id);
    commit(part, `work on ${id}`);
    assert.equal(rickshaw(part, "done").code, 0);
  }
  // The mistake that the lead skill warns about: merging in the wrong checkout. `status` shows it.
  git(root, "merge", "-q", "--no-ff", "-m", "wrong", "ready/GH-25-p1");
  assert.match(rickshaw(root, "status", "25").out, /GH-25-p1 {2}ready/);
  git(root, "reset", "-q", "--hard", "HEAD~1");
  git(tree, "merge", "-q", "--no-ff", "-m", "right", "ready/GH-25-p1");
  assert.match(rickshaw(root, "status", "25").out, /GH-25-p1 {2}landed/);
  assert.match(rickshaw(root, "status", "24").out, /GH-24-p1 {2}ready/);
  assert.equal(rickshaw(root, "part", "25", "2").code, 0, "a part that landed makes room");
});

test("lead names the folder of each open item, from every worktree", (t) => {
  const { root, tree, context } = busy(t);
  const ann = { CLAUDE_CODE_SESSION_ID: "ann" };
  process.env.CLAUDE_CODE_SESSION_ID = "ann";
  try {
    start(["2"], context());
    start(["1", "--resume"], context());
  } finally {
    delete process.env.CLAUDE_CODE_SESSION_ID;
  }
  for (const cwd of [root, tree]) {
    const { code, out } = rickshawWith(ann, cwd, "lead");
    assert.equal(code, 0, out);
    assert.ok(out.includes(`GH-1  on ${FIRST}, in ${root}, last changed`), out);
    assert.ok(out.includes(`GH-2  on ${SECOND}, in ${tree}, last changed`), out);
  }
  assert.equal(rickshawWith({ CLAUDE_CODE_SESSION_ID: "bob" }, tree, "lead").code, 1, "one lead for all of them");
  git(tree, "switch", "-q", "--detach");
  assert.match(rickshawWith(ann, root, "lead").out, /GH-2 {2}on GH-2-second, last changed/);
});
