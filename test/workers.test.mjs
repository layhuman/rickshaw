import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { newItemFile } from "../lib/items.mjs";
import { commit, git, project, rickshaw, rickshawLater, write } from "./helpers.mjs";

const ITEM = "docs/items/GH-24.md";

/** A project whose item GH-24 is planned with four parts. */
function planned(t, settings) {
  const root = project(t, settings);
  git(root, "switch", "-q", "-c", "GH-24-link");
  const brief = [1, 2, 3, 4].map((n) => `### Part ${n}: thing ${n}\nDo it.\n`).join("\n");
  const file = newItemFile({ id: "GH-24", title: "Link", url: "u", body: "Broken." })
    .replace("## Acceptance checks\n", "## Acceptance checks\n\n- It works.\n")
    .replace("## Plan\n", `## Plan\n\n${brief}`);
  write(root, ITEM, file);
  commit(root, "plan");
  return root;
}

const treeOf = (root, part) => path.join(path.dirname(root), "shop-worktrees", part);

function work(root, part, file = `${part}.txt`) {
  const tree = treeOf(root, part);
  write(tree, file, "done\n");
  commit(tree, `work on ${part}`);
  return tree;
}

test("a part gets a worktree on its own branch and a prompt for the worker", (t) => {
  const root = planned(t, { install: 'node -e "require(\'fs\').writeFileSync(\'installed\', \'\')"' });
  const result = rickshaw(root, "part", "24", "1");
  assert.equal(result.code, 0, result.err);
  const tree = treeOf(root, "GH-24-p1");
  assert.equal(git(tree, "branch", "--show-current"), "GH-24-p1");
  assert.ok(fs.existsSync(path.join(tree, ITEM)));
  assert.ok(fs.existsSync(path.join(tree, "installed")));
  assert.ok(result.out.includes(tree));
  assert.match(result.out, /worker for part 1 of GH-24/);
});

test("with --branch-only the worker brings its own worktree", (t) => {
  const root = planned(t);
  const result = rickshaw(root, "part", "24", "1", "--branch-only");
  assert.equal(result.code, 0, result.err);
  assert.equal(fs.existsSync(treeOf(root, "GH-24-p1")), false);
  assert.match(result.out, /git switch GH-24-p1/);
  const own = path.join(path.dirname(root), "kilo");
  git(root, "worktree", "add", "-q", "--detach", own);
  git(own, "switch", "-q", "GH-24-p1");
  write(own, "a.txt", "a");
  commit(own, "work");
  assert.equal(rickshaw(own, "done").code, 0);
  assert.match(rickshaw(root, "status", "24").out, /GH-24-p1 {2}ready/);
});

test("a part needs committed acceptance checks and a committed brief", (t) => {
  const root = planned(t);
  assert.match(rickshaw(root, "part", "24", "9").err, /Part 9/);
  const text = fs.readFileSync(path.join(root, ITEM), "utf8");
  write(root, ITEM, `${text.replace("## Notes", "### Part 9: more\n\n## Notes")}`);
  assert.match(rickshaw(root, "part", "24", "9").err, /not|no committed/);
  write(root, ITEM, text.replace("- It works.", ""));
  commit(root, "no checks");
  assert.match(rickshaw(root, "part", "24", "1").err, /acceptance checks/);
  assert.deepEqual(git(root, "branch", "--list", "GH-24-p*"), "");
});

test("only three parts can be under way at once", (t) => {
  const root = planned(t);
  for (const n of ["1", "2", "3"]) assert.equal(rickshaw(root, "part", "24", n, "--branch-only").code, 0);
  assert.match(rickshaw(root, "part", "24", "4").err, /limit/);
  assert.match(rickshaw(root, "part", "24", "1").err, /already exists/);
});

test("done refuses unfinished work and failing checks, then signals", (t) => {
  const root = planned(t);
  rickshaw(root, "part", "24", "1");
  const tree = treeOf(root, "GH-24-p1");
  assert.match(rickshaw(tree, "done").err, /Nothing has been committed/);
  write(tree, "broken", "");
  assert.match(rickshaw(tree, "done").err, /uncommitted/);
  commit(tree, "breaks the check");
  assert.match(rickshaw(tree, "done").err, /failed/);
  assert.match(rickshaw(root, "status", "24").out, /running/);
  git(tree, "rm", "-q", "broken");
  write(tree, "a.txt", "a");
  commit(tree, "fix");
  assert.equal(rickshaw(tree, "done").code, 0);
  assert.equal(git(root, "rev-parse", "ready/GH-24-p1"), git(tree, "rev-parse", "HEAD"));
});

test("the check is told where the part started", (t) => {
  const root = planned(t, { verify: "node -e \"require('fs').writeFileSync(require('path').join('..', 'base'), process.argv[1])\" {base}" });
  const start = git(root, "rev-parse", "HEAD");
  rickshaw(root, "part", "24", "1");
  const tree = work(root, "GH-24-p1");
  assert.equal(rickshaw(tree, "done").code, 0);
  assert.equal(fs.readFileSync(path.join(path.dirname(tree), "base"), "utf8"), start);
});

test("worker commands refuse to run in the lead's checkout", (t) => {
  const root = planned(t);
  for (const args of [["done"], ["blocked", "why?"]]) assert.match(rickshaw(root, ...args).err, /worker's command/);
});

test("a question reaches the lead without touching the worker's branch or files", (t) => {
  const root = planned(t);
  rickshaw(root, "part", "24", "1");
  const tree = treeOf(root, "GH-24-p1");
  write(tree, "half.txt", "half");
  const before = git(tree, "rev-parse", "HEAD");
  assert.equal(rickshaw(tree, "blocked", "Which colour?\nRed or blue?").code, 0);
  assert.equal(git(tree, "rev-parse", "HEAD"), before);
  assert.ok(fs.existsSync(path.join(tree, "half.txt")));
  const waited = rickshaw(root, "wait", "24");
  assert.equal(waited.code, 2);
  assert.match(waited.out, /blocked: Which colour\?\nRed or blue\?/);

  write(root, "../answer.md", "Blue.\n");
  const back = rickshaw(root, "return", "GH-24-p1", "../answer.md");
  assert.match(back.out, /Blue\./);
  assert.ok(back.out.includes(tree));
  assert.match(rickshaw(root, "status", "24").out, /running/);
});

test("a returned part has to signal again, and a landed one cannot be returned", (t) => {
  const root = planned(t);
  rickshaw(root, "part", "24", "1");
  const tree = work(root, "GH-24-p1");
  rickshaw(tree, "done");
  write(root, "../findings.md", "1. Add a test.\n");
  assert.equal(rickshaw(root, "return", "GH-24-p1", "../findings.md").code, 0);
  assert.match(rickshaw(root, "return", "GH-24-p1", "../findings.md").err, /running/);
  work(root, "GH-24-p1", "test.txt");
  rickshaw(tree, "done");
  git(root, "merge", "-q", "--no-ff", "-m", "merge", "ready/GH-24-p1");
  assert.match(rickshaw(root, "status", "24").out, /landed/);
  assert.match(rickshaw(root, "return", "GH-24-p1", "../findings.md").err, /landed/);
  assert.match(rickshaw(tree, "done").err, /already been merged/);
});

test("wait returns when the last worker signals, or the first one with --any", async (t) => {
  const root = planned(t);
  rickshaw(root, "part", "24", "1");
  rickshaw(root, "part", "24", "2");
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.01").code, 3);

  rickshaw(work(root, "GH-24-p1"), "done");
  assert.equal(rickshaw(root, "wait", "24", "--any").code, 0);
  let finished = false;
  const waiting = rickshawLater(root, "wait", "24").then((result) => ((finished = true), result));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(finished, false);
  rickshaw(work(root, "GH-24-p2"), "done");
  const result = await waiting;
  assert.equal(result.code, 0);
  assert.match(result.out, /GH-24-p1 {2}ready[\s\S]*GH-24-p2 {2}ready/);
});

test("waiting for an item without parts is a mistake, not a long wait", (t) => {
  const root = planned(t);
  assert.match(rickshaw(root, "wait", "24").err, /no parts/);
  assert.match(rickshaw(root, "wait", "99").err, /rickshaw start GH-99/);
});
