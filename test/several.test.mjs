// Several items at once: each further one gets a worktree of its own.
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { Git } from "../lib/git.mjs";
import { finish, start } from "../lib/lifecycle.mjs";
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

/** Both items are under way, and GH-2 is finished and merged into main while GH-1 still has changes. */
function merged(t) {
  const setup = busy(t);
  const { root, tree, context } = setup;
  write(root, "half.txt", "half");
  fs.appendFileSync(path.join(root, ".git/info/exclude"), ".env\nnode_modules/\n");
  start(["2"], context());
  const file = path.join(tree, "docs/items/GH-2.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  commit(tree, "GH-2 second");
  git(root, "branch", "-f", "main", SECOND);
  return setup;
}

/** Runs finish, checks that it refused and changed nothing, and returns its message. */
function refused(setup, { args = ["2"], context = setup.context(), folder = setup.tree } = {}) {
  const look = () => [state(setup.root), fs.existsSync(folder) && git(folder, "status", "--porcelain", "--ignored"), setup.tracker.list()];
  const before = look();
  let message;
  assert.throws(() => finish(args, context), (error) => ((message = error.message), true));
  assert.deepEqual(look(), before);
  return message;
}

test("finish removes the worktree of one item and leaves the other as it was", (t) => {
  const setup = merged(t);
  const { root, tree, tracker, context } = setup;
  git(root, "branch", "GH-1-p1", FIRST);
  const before = [git(root, "status", "--porcelain"), git(root, "rev-parse", FIRST)];
  finish(["2"], context());
  assert.equal(fs.existsSync(tree), false);
  assert.deepEqual(branches(root), [FIRST, "GH-1-p1", "main"]);
  assert.equal(git(root, "branch", "--show-current"), FIRST);
  assert.deepEqual([git(root, "status", "--porcelain"), git(root, "rev-parse", FIRST)], before);
  assert.equal(fs.readFileSync(path.join(root, "half.txt"), "utf8"), "half");
  assert.deepEqual([tracker.get("GH-1").status, tracker.get("GH-2").status], ["Doing", "Merged"]);
});

test("the item in the main checkout can be finished first, while the other one goes on", (t) => {
  const { root, tree, tracker, context } = busy(t);
  start(["2"], context());
  const file = path.join(root, FILE);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  commit(root, "GH-1");
  git(root, "branch", "-f", "main", FIRST);
  const before = git(tree, "status", "--porcelain");
  finish(["1"], context());
  assert.equal(git(root, "branch", "--show-current"), "main");
  assert.equal(git(tree, "branch", "--show-current"), SECOND);
  assert.equal(git(tree, "status", "--porcelain"), before);
  assert.equal(tracker.get("GH-2").status, "Doing");
});

test("finish refuses inside a worktree of Rickshaw, and says where to run it", (t) => {
  const setup = merged(t);
  const message = refused(setup, { args: ["2", "--delete-remote"], context: setup.at(setup.tree) });
  assert.ok(message.includes(`cd "${setup.root}"\n  rickshaw finish GH-2 --delete-remote`), message);
});

test("finish refuses while the item's worktree has changes, even if a setting hides new files", (t) => {
  const setup = merged(t);
  write(setup.tree, "left.txt", "left");
  assert.match(refused(setup), /uncommitted/);
  git(setup.root, "config", "status.showUntrackedFiles", "no");
  assert.match(refused(setup), /uncommitted/);
  assert.match(refused(setup, { args: ["2", "--delete-ignored"] }), /uncommitted/);
  assert.equal(fs.readFileSync(path.join(setup.tree, "left.txt"), "utf8"), "left");
});

test("finish refuses while the item's worktree is on something else, or is not there", (t) => {
  const setup = merged(t);
  const { root, tree, context } = setup;
  git(tree, "switch", "-q", "--detach");
  commitEmpty(tree);
  assert.match(refused(setup), /is not on GH-2-second[\s\S]*Nothing was changed/);
  git(tree, "switch", "-q", SECOND);
  fs.rmSync(tree, { recursive: true });
  const message = refused(setup);
  assert.match(message, /is not there/);
  follow(root, message);
  finish(["2"], context());
  assert.deepEqual(branches(root), [FIRST, "main"]);
});

const commitEmpty = (cwd) => git(cwd, "commit", "-q", "--allow-empty", "-m", "only here");

test("finish never deletes ignored files without being told, except exact copies", (t) => {
  const setup = merged(t);
  const { root, tree, context } = setup;
  write(root, ".env", "KEY=1");
  write(tree, ".env", "KEY=2");
  write(tree, "node_modules/a/index.js", "a");
  const message = refused(setup);
  assert.match(message, /ignores[\s\S]* {4}\.env\n {4}node_modules\/\n[\s\S]*rickshaw finish GH-2 --delete-ignored/);
  write(tree, ".env", "KEY=1");
  const second = refused(setup);
  assert.match(second, /node_modules/);
  assert.doesNotMatch(second, / {4}\.env/, "the main checkout has the same file");
  fs.rmSync(path.join(root, ".env"));
  assert.match(refused(setup), / {4}\.env/);
  finish(["2", "--delete-ignored"], context());
  assert.equal(fs.existsSync(tree), false);
  assert.equal(setup.tracker.get("GH-2").status, "Merged");
});

test("finish goes on by itself if the only ignored files are copies", (t) => {
  const { root, tree, context } = merged(t);
  for (const cwd of [root, tree]) write(cwd, ".env", "KEY=1");
  finish(["2"], context());
  assert.equal(fs.existsSync(tree), false);
  assert.equal(fs.readFileSync(path.join(root, ".env"), "utf8"), "KEY=1");
});

test("finish looks for ignored files in the experiment's worktree, but not in those of parts", (t) => {
  const setup = busy(t);
  const { root, tree, context } = setup;
  fs.appendFileSync(path.join(root, ".git/info/exclude"), ".env\n");
  const experiment = treeOf(root, "try-idea");
  git(root, "worktree", "add", "-q", "-b", "try/idea", experiment, "main");
  write(experiment, "idea.txt", "idea");
  commit(experiment, "idea");
  start(["2", "--from", "idea"], context());
  const file = path.join(tree, "docs/items/GH-2.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  commit(tree, "GH-2 second");
  const part = treeOf(root, "GH-2-p1");
  git(root, "worktree", "add", "-q", "-b", "GH-2-p1", part, SECOND);
  git(root, "branch", "-f", "main", SECOND);
  for (const cwd of [part, experiment]) write(cwd, ".env", "KEY=3");
  const message = refused(setup, { folder: experiment });
  assert.ok(message.includes(experiment), message);
  fs.rmSync(path.join(experiment, ".env"));
  finish(["2"], context());
  for (const folder of [tree, part, experiment]) assert.equal(fs.existsSync(folder), false, folder);
});

/** What an action writes on standard error. */
function noted(t, action) {
  const mock = t.mock.method(process.stderr, "write", () => true);
  try {
    action();
    return mock.mock.calls.map((call) => call.arguments[0]).join("");
  } finally {
    mock.mock.restore();
  }
}

test("finish completes the rest if git refuses to remove the worktree, and says how to go on", (t) => {
  const { root, tree, tracker, context } = merged(t);
  git(root, "worktree", "lock", tree);
  const said = noted(t, () => finish(["2"], context()));
  assert.equal(tracker.get("GH-2").status, "Merged");
  assert.match(said, /Kept GH-2-second: its worktree could not be removed[\s\S]*locked/);
  assert.ok(fs.existsSync(path.join(tree, "docs/items/GH-2.md")));
  git(root, "worktree", "unlock", tree);
  follow(root, said);
  assert.deepEqual(branches(root), [FIRST, "main"]);
});

test("finish completes the rest if a folder is in use, and says what is left", { skip: process.getuid?.() === 0 && "root may delete everything" }, async (t) => {
  const { root, tree, tracker, context } = merged(t);
  const busyFolder = path.join(tree, "docs/items");
  let release;
  if (process.platform === "win32") {
    // On Windows, the folder that a program runs in cannot be deleted.
    const child = spawn(process.execPath, ["-e", "console.log('here'); setInterval(() => {}, 1000)"], { cwd: busyFolder, stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((resolve) => child.stdout.once("data", resolve));
    release = () => new Promise((resolve) => (child.once("close", resolve), child.kill()));
  } else {
    fs.chmodSync(busyFolder, 0o555);
    release = async () => fs.chmodSync(busyFolder, 0o755);
  }
  let said;
  try {
    said = noted(t, () => finish(["2"], context()));
  } finally {
    await release();
  }
  assert.equal(tracker.get("GH-2").status, "Merged");
  assert.ok(said.includes(`${tree} could not be deleted completely`), said);
  assert.deepEqual(branches(root), [FIRST, "main"]);
  assert.ok(fs.existsSync(tree));
});

test("return keeps the signal of a part if it has to refuse, and a mistake in another setting does not matter", (t) => {
  const root = planned(t);
  assert.equal(rickshaw(root, "part", "24", "1").code, 0);
  const part = treeOf(root, "GH-24-p1");
  assert.equal(rickshaw(part, "blocked", "Which one?").code, 0);
  const settings = JSON.parse(fs.readFileSync(path.join(root, ".rickshaw/project.json"), "utf8"));
  write(root, "../answer.md", "Yes.\n");
  const withSettings = (change) => {
    git(root, "switch", "-q", "GH-24-link");
    write(root, ".rickshaw/project.json", JSON.stringify({ ...settings, ...change }));
    commit(root, "settings");
    git(root, "switch", "-q", "main");
  };
  withSettings({ install: 7 });
  assert.match(rickshaw(root, "return", "GH-24-p1", "../answer.md").err, /"install" must be a command/);
  assert.match(rickshaw(root, "status", "24").out, /blocked: Which one\?/);
  withSettings({ somethingNew: true });
  const { code, err } = rickshaw(root, "return", "GH-24-p1", "../answer.md");
  assert.equal(code, 0, err);
});

test("a failed claim in start --resume leaves no worktree, and a branch only if it was here", (t) => {
  const { root, tree, tracker, context } = busy(t);
  start(["2"], context());
  commit(tree, "plan");
  const origin = path.join(path.dirname(root), "origin.git");
  git(root, "clone", "-q", "--bare", root, origin);
  git(root, "remote", "add", "origin", origin);
  git(root, "fetch", "-q");
  git(root, "worktree", "remove", tree);
  tracker.release("GH-2");
  const { claim } = tracker;
  for (const isHere of [true, false]) {
    if (!isHere) git(root, "branch", "-q", "-D", SECOND);
    const before = state(root);
    tracker.claim = () => {
      throw new Error("no connection");
    };
    assert.throws(() => start(["2", "--resume"], context()), /no connection/);
    assert.deepEqual(state(root), before);
    assert.equal(fs.existsSync(tree), false);
  }
  tracker.claim = claim;
  start(["2", "--resume"], context());
  assert.equal(git(tree, "branch", "--show-current"), SECOND);
});

test("start never deletes a branch that another session made in the meantime", (t) => {
  const { root, context } = busy(t);
  const { git: real, ...rest } = context();
  const theirs = git(root, "commit-tree", "main^{tree}", "-p", "main", "-m", "theirs");
  const late = Object.create(real, { run: { value: (args, options) => {
    if (args[0] === "worktree" && args[1] === "add") git(root, "branch", SECOND, theirs);
    return real.run(args, options);
  } } });
  assert.throws(() => start(["2"], { ...rest, git: late }), /already exists/);
  assert.equal(git(root, "rev-parse", SECOND), theirs);
});

test("finish refuses changes that git was told to hide, and accepts marked files without any", (t) => {
  for (const mark of ["skip-worktree", "assume-unchanged"]) {
    const setup = merged(t);
    const { tree, context } = setup;
    git(tree, "update-index", `--${mark}`, "check.mjs");
    const original = fs.readFileSync(path.join(tree, "check.mjs"));
    write(tree, "check.mjs", "mine");
    const message = refused(setup, { args: ["2", "--delete-ignored"] });
    assert.match(message, /told not to look at[\s\S]* {4}check\.mjs/);
    assert.equal(fs.readFileSync(path.join(tree, "check.mjs"), "utf8"), "mine");
    fs.writeFileSync(path.join(tree, "check.mjs"), original);
    assert.deepEqual(context().git.hiddenIn(tree), []);
    write(tree, "check.mjs", "mine");
    // What the message suggests makes git see the change again.
    follow(setup.root, message);
    assert.match(git(tree, "status", "--porcelain"), /M check\.mjs/);
    git(tree, "restore", "check.mjs");
    finish(["2"], context());
    assert.equal(fs.existsSync(tree), false);
  }
});

test("finish deletes the branches even if the folder of the worktrees is a link", (t) => {
  const { root, tree, tracker, seed, context } = busy(t);
  const elsewhere = path.join(path.dirname(root), "disk");
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.dirname(tree), "junction");
  seed({ title: "Third" });
  for (const id of ["2", "3"]) start([id], context());
  for (const [id, left] of [["2", ["GH-3"]], ["3", []]]) {
    const folder = treeOf(root, `GH-${id}`);
    const file = path.join(folder, `docs/items/GH-${id}.md`);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
    commit(folder, `GH-${id}`);
    const branch = git(folder, "branch", "--show-current");
    git(root, "branch", "-f", "main", branch);
    finish([id], context());
    assert.equal(tracker.get(`GH-${id}`).status, "Merged");
    assert.equal(branches(root).includes(branch), false);
    // The link is the user's own. On Windows, it could be removed while it still leads to other items.
    assert.ok(fs.lstatSync(path.dirname(tree)).isSymbolicLink());
    assert.deepEqual(fs.readdirSync(path.dirname(tree)), left);
  }
});

test("finish judges hidden symbolic links by where they point, and not by what is there", { skip: process.platform === "win32" && "links need a special right on Windows" }, (t) => {
  const setup = busy(t);
  const { root, tree, context } = setup;
  start(["2"], context());
  fs.symlinkSync("check.mjs", path.join(tree, "link"));
  const file = path.join(tree, "docs/items/GH-2.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  commit(tree, "GH-2");
  git(root, "branch", "-f", "main", SECOND);
  git(tree, "update-index", "--skip-worktree", "link");
  assert.deepEqual(context().git.hiddenIn(tree), []);
  fs.rmSync(path.join(tree, "link"));
  fs.symlinkSync("nowhere", path.join(tree, "link"));
  assert.match(refused(setup), / {4}link\n/);
  // A link in place of a file is a change as well.
  git(tree, "update-index", "--skip-worktree", "check.mjs");
  fs.rmSync(path.join(tree, "check.mjs"));
  fs.symlinkSync("link", path.join(tree, "check.mjs"));
  assert.deepEqual(context().git.hiddenIn(tree).sort(), ["check.mjs", "link"]);
  // Deleted ones hold nothing to lose.
  for (const name of ["check.mjs", "link"]) fs.rmSync(path.join(tree, name));
  finish(["2"], context());
  assert.equal(fs.existsSync(tree), false);
});

test("hidden files are compared as git stores them, whatever their line endings and names", (t) => {
  const { root, context } = setUp(t);
  const names = ["windows.txt", "other.txt", ...(process.platform === "win32" ? [] : ['"quoted".txt', "two\nlines.txt"])];
  git(root, "config", "core.autocrlf", "false");
  for (const name of names) write(root, name, "a\r\nb\r\n");
  commit(root, "Windows line endings");
  for (const name of names) git(root, "update-index", "--skip-worktree", "--", name);
  const hidden = () => context().git.hiddenIn(root).sort();
  for (const setting of ["false", "true"]) {
    git(root, "config", "core.autocrlf", setting);
    assert.deepEqual(hidden(), [], setting);
  }
  for (const name of names) write(root, name, "c\r\n");
  assert.deepEqual(hidden(), [...names].sort());
});

test("finish gives advice, and does not crash, if a file has taken the place of a hidden file's folder", (t) => {
  const setup = merged(t);
  const { root, tree, context } = setup;
  write(tree, "folder/hidden.txt", "a");
  write(tree, "-dash.txt", "a");
  commit(tree, "more files");
  git(root, "branch", "-f", "main", SECOND);
  git(tree, "update-index", "--skip-worktree", "--", "folder/hidden.txt", "-dash.txt");
  fs.rmSync(path.join(tree, "folder"), { recursive: true });
  write(tree, "folder", "mine");
  assert.match(refused(setup), /has uncommitted changes/);
  fs.rmSync(path.join(tree, "folder"));
  // The advice also works for a name that looks like an option.
  write(tree, "-dash.txt", "mine");
  follow(root, refused(setup));
  assert.match(git(tree, "status", "--porcelain"), /M -dash\.txt/);
  git(tree, "restore", "--", "-dash.txt");
  finish(["2"], context());
  assert.equal(fs.existsSync(tree), false);
});

test("finish refuses a hidden file whose name it cannot read", { skip: process.platform !== "linux" && "only Linux has names that are not UTF-8" }, (t) => {
  const setup = merged(t);
  const { root, tree } = setup;
  const name = Buffer.from([0x61, 0xff, 0x62]);
  const file = Buffer.concat([Buffer.from(`${tree}/`), name]);
  fs.writeFileSync(file, "a");
  commit(tree, "an old name");
  git(root, "branch", "-f", "main", SECOND);
  execFileSync("git", ["update-index", "--skip-worktree", "-z", "--stdin"], { cwd: tree, input: name });
  fs.writeFileSync(file, "mine");
  assert.match(refused(setup), /told not to look at/);
  assert.equal(fs.readFileSync(file, "utf8"), "mine");
});
