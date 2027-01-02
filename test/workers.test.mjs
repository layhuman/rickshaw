import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newItemFile } from "../lib/items.mjs";
import { ITEM, commit, fakeTool, git, planSecond, planned, project, rickshaw, rickshawLater, treeOf, write } from "./helpers.mjs";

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

test("a worker started with a key in mixed case is followed by the item's ID", (t) => {
  fakeTool(t, "kilo", "");
  const root = project(t, {
    tracker: { type: "youtrack", url: "https://acme.youtrack.cloud", project: "ShopClone1" },
    workers: { glm: { tool: "kilo", model: "zai/glm-flash", commands: [] } },
  });
  git(root, "switch", "-q", "-c", "ShopClone1-3-link");
  const text = newItemFile({ id: "ShopClone1-3", title: "Link", url: "u", body: "Broken." })
    .replace("## Acceptance checks\n", "## Acceptance checks\n\n- It works.\n")
    .replace("## Plan\n", "## Plan\n\n### Part 1: link\nDo it.\n");
  write(root, "docs/items/ShopClone1-3.md", text);
  commit(root, "plan");
  const result = rickshaw(root, "part", "shopclone1-3", "1", "--worker", "glm");
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /rickshaw watch ShopClone1-3$/m);
});

test("with --branch-only the worker brings its own worktree", (t) => {
  const root = planned(t);
  const result = rickshaw(root, "part", "24", "1", "--branch-only");
  assert.equal(result.code, 0, result.err);
  assert.equal(fs.existsSync(treeOf(root, "GH-24-p1")), false);
  const own = path.join(path.dirname(root), "kilo");
  git(root, "worktree", "add", "-q", "--detach", own);
  // The tool may have copied files that git ignores, so the command it is given must not replace them.
  const command = /run `git (switch [^`]*GH-24-p1)`/.exec(result.out)[1].split(" ");
  git(root, "switch", "-q", "GH-24-p1");
  write(root, "secret.env", "theirs");
  commit(root, "a file that others ignore");
  git(root, "switch", "-q", "GH-24-link");
  fs.appendFileSync(path.join(root, ".git/info/exclude"), "secret.env\n");
  write(own, "secret.env", "mine");
  assert.throws(() => git(own, ...command), /secret\.env/);
  assert.equal(fs.readFileSync(path.join(own, "secret.env"), "utf8"), "mine");
  fs.rmSync(path.join(own, "secret.env"));
  git(own, ...command);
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

test("the limit counts the parts of all items, from any checkout, but not what is finished or left over", (t) => {
  const root = planned(t, { maxParts: 2 });
  planSecond(root);
  const start = (id, n, cwd = root) => rickshaw(cwd, "part", id, n);
  assert.equal(start("24", "1").code, 0);
  assert.equal(start("25", "1").code, 0);
  for (const cwd of [root, treeOf(root, "GH-24-p1")]) {
    const refused = start("25", "2", cwd);
    assert.equal(refused.code, 1);
    assert.match(refused.err, /limit[\s\S]*GH-24-p1, GH-25-p1/);
  }
  assert.equal(git(root, "branch", "--list", "GH-25-p2"), "");
  assert.equal(fs.existsSync(treeOf(root, "GH-25-p2")), false);

  // Landed in its item, so it no longer counts.
  assert.equal(rickshaw(work(root, "GH-24-p1"), "done").code, 0);
  assert.match(start("25", "2").err, /limit/);
  git(root, "merge", "-q", "--no-ff", "-m", "land", "ready/GH-24-p1");
  assert.equal(start("25", "2").code, 0);
  assert.match(start("24", "2").err, /GH-25-p1, GH-25-p2/);

  // The item is gone, but a tool still has its parts checked out.
  git(root, "branch", "-D", "GH-25-image");
  assert.equal(start("24", "2").code, 0);
});

test("a finished item does not count, even if a tool still has its branches checked out", (t) => {
  const root = planned(t, { maxParts: 1 });
  planSecond(root);
  assert.equal(rickshaw(root, "part", "25", "1", "--branch-only").code, 0);
  assert.match(rickshaw(root, "part", "24", "1").err, /limit/);
  git(root, "switch", "-q", "GH-25-image");
  const file = path.join(root, "docs/items/GH-25.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  commit(root, "outcome");
  git(root, "switch", "-q", "GH-24-link");
  assert.match(rickshaw(root, "part", "24", "1").err, /limit/);
  git(root, "branch", "-f", "main", "GH-25-image");
  assert.equal(rickshaw(root, "part", "24", "1").code, 0);
});

test("an item with two branches does not stop the parts of another item", (t) => {
  const root = planned(t, { maxParts: 2 });
  planSecond(root);
  rickshaw(root, "part", "25", "1");
  rickshaw(work(root, "GH-25-p1"), "done");
  git(root, "branch", "GH-25-copy", "GH-25-image");
  assert.equal(rickshaw(root, "part", "24", "1").code, 0);
  assert.match(rickshaw(root, "part", "24", "2").err, /GH-24-p1, GH-25-p1/);
  git(root, "branch", "-f", "GH-25-copy", "ready/GH-25-p1");
  assert.equal(rickshaw(root, "part", "24", "2").code, 0);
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

/** A check that prints what the file `says` holds, and fails when `broken` exists. */
const TALKING = "import fs from 'node:fs';\nif (fs.existsSync('says')) process.stdout.write(fs.readFileSync('says', 'utf8'));\nconsole.error('stderr SKIPPED too'.slice(fs.existsSync('says') ? 0 : 14));\nprocess.exitCode = fs.existsSync('broken') ? 1 : 0;\n";

test("checks that were skipped are shown to the lead, and the part is still ready", (t) => {
  const root = planned(t, { verify: "node talk.mjs", skipped: "SKIPPED" });
  write(root, "talk.mjs", TALKING);
  commit(root, "a check that talks");
  rickshaw(root, "part", "24", "1");
  const tree = treeOf(root, "GH-24-p1");
  write(tree, "says", "ok 1\n\u001b[33mSKIPPED\u001b[0m browser\u0000 tests\nskipped in small letters\nSKIPPED at the end");
  write(tree, "broken", "");
  commit(tree, "work");
  const refused = rickshaw(tree, "done");
  assert.match(refused.err, /failed/);
  assert.equal(refused.code, 1);
  assert.doesNotMatch(rickshaw(root, "status", "24").out, /SKIPPED/);

  git(tree, "rm", "-q", "broken");
  commit(tree, "repair");
  const done = rickshaw(tree, "done");
  assert.equal(done.code, 0, done.err);
  assert.match(done.err, /ok 1/);
  assert.match(done.out, /skipped here[\s\S]*SKIPPED browser tests[\s\S]*is ready/);
  assert.equal(git(root, "rev-parse", "ready/GH-24-p1"), git(tree, "rev-parse", "HEAD"));
  for (const command of ["status", "wait"]) {
    const { code, out } = rickshaw(root, command, "24");
    assert.equal(code, 0);
    assert.match(out, /GH-24-p1 {2}ready at \w{7}, but some checks were skipped/);
    for (const line of ["SKIPPED browser tests", "SKIPPED at the end", "stderr SKIPPED too"]) assert.ok(out.split("\n").includes(`    ${line}`), line);
    assert.doesNotMatch(out, /ok 1|small letters/);
  }

  // The next round starts without them, and a check that skips nothing leaves nothing behind.
  const findings = path.join(path.dirname(root), "findings.md");
  fs.writeFileSync(findings, "1. Again.");
  assert.equal(rickshaw(root, "return", "GH-24-p1", findings).code, 0);
  assert.doesNotMatch(rickshaw(root, "status", "24").out, /SKIPPED/);
  git(root, "config", "branch.ready/GH-24-p1.description", "SKIPPED long ago");
  git(tree, "rm", "-q", "says");
  commit(tree, "no more skipping");
  assert.equal(rickshaw(tree, "done").code, 0);
  assert.match(rickshaw(root, "status", "24").out, /ready at \w{7}$/m);
  assert.doesNotMatch(rickshaw(root, "status", "24").out, /SKIPPED/);
});

test("spaces in the mark of a skipped check count", (t) => {
  const root = planned(t, { verify: "node talk.mjs", skipped: "  SKIPPED" });
  write(root, "talk.mjs", TALKING);
  commit(root, "a check that talks");
  rickshaw(root, "part", "24", "1");
  const tree = treeOf(root, "GH-24-p1");
  write(tree, "says", "  SKIPPED browser\nNOT SKIPPED\n");
  commit(tree, "work");
  const { code, out } = rickshaw(tree, "done");
  assert.equal(code, 0);
  assert.match(out, /^ {4}SKIPPED browser$/m);
  assert.doesNotMatch(out, /NOT SKIPPED/);
});

test("skipped checks are not shown any more once the part has landed", (t) => {
  const root = planned(t, { verify: "node talk.mjs", skipped: "SKIPPED" });
  write(root, "talk.mjs", TALKING);
  commit(root, "a check that talks");
  rickshaw(root, "part", "24", "1");
  assert.equal(rickshaw(work(root, "GH-24-p1", "says"), "done").code, 0);
  assert.match(rickshaw(root, "status", "24").out, /SKIPPED/);
  git(root, "merge", "-q", "--no-ff", "ready/GH-24-p1");
  assert.match(rickshaw(root, "status", "24").out, /landed at \w{7}$/m);
  assert.doesNotMatch(rickshaw(root, "status", "24").out, /SKIPPED/);
});

test("if the skipped checks cannot be noted, done says that the part is not ready", (t) => {
  const root = planned(t, { verify: "node talk.mjs", skipped: "SKIPPED" });
  write(root, "talk.mjs", TALKING);
  commit(root, "a check that talks");
  rickshaw(root, "part", "24", "1");
  const tree = work(root, "GH-24-p1", "says");
  const lock = path.join(root, ".git/config.lock");
  fs.writeFileSync(lock, "");
  const failed = rickshaw(tree, "done");
  assert.equal(failed.code, 1);
  assert.match(failed.err, /checks passed, but GH-24-p1 is not marked as ready[\s\S]*could not lock[\s\S]*run `rickshaw done` again/);
  assert.match(rickshaw(root, "status", "24").out, /running/);
  fs.rmSync(lock);
  assert.equal(rickshaw(tree, "done").code, 0);
});

test("the output of the check appears while it still runs", async (t) => {
  const root = planned(t, { verify: "node slow.mjs", skipped: "SKIPPED" });
  // It ends well only if somebody who saw its first line answers.
  write(root, "slow.mjs", "import fs from 'node:fs';\nconsole.log('it has begun');\nfor (let i = 0; i < 200 && !fs.existsSync('../go'); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));\nprocess.exitCode = fs.existsSync('../go') ? 0 : 1;\n");
  commit(root, "a slow check");
  rickshaw(root, "part", "24", "1");
  const tree = work(root, "GH-24-p1");
  const child = spawn(process.execPath, [fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url)), "done"], { cwd: tree });
  let err = "";
  child.stderr.on("data", (chunk) => {
    err += chunk;
    if (err.includes("it has begun")) fs.writeFileSync(path.join(path.dirname(tree), "go"), "");
  });
  assert.equal(await new Promise((resolve) => child.on("close", resolve)), 0, err);
});

test("many skipped checks are shortened, and without the setting nobody looks for them", (t) => {
  const root = planned(t, { verify: "node talk.mjs", skipped: "SKIPPED" });
  write(root, "talk.mjs", TALKING);
  commit(root, "a check that talks");
  rickshaw(root, "part", "24", "1");
  const tree = treeOf(root, "GH-24-p1");
  write(tree, "says", `${Array.from({ length: 30 }, (_, i) => `SKIPPED ${i} ${"x".repeat(300)}`).join("\n")}\n`);
  commit(tree, "work");
  assert.equal(rickshaw(tree, "done").code, 0);
  const { out } = rickshaw(root, "status", "24");
  assert.match(out, /\(and 11 more\)/);
  assert.ok(out.split("\n").every((line) => line.length < 220));

  const settings = path.join(tree, ".rickshaw/project.json");
  const { skipped, ...others } = JSON.parse(fs.readFileSync(settings, "utf8"));
  fs.writeFileSync(settings, JSON.stringify(others));
  commit(tree, "without the setting");
  assert.equal(rickshaw(tree, "done").code, 0);
  assert.doesNotMatch(rickshaw(root, "status", "24").out, /SKIPPED/);
});

test("a program that the check leaves running does not hold up done", (t) => {
  const root = planned(t, { verify: "node leave.mjs", skipped: "SKIPPED" });
  write(root, "leave.mjs", "import { spawn } from 'node:child_process';\nspawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { stdio: 'inherit', detached: true }).unref();\nconsole.log('SKIPPED one');\n");
  commit(root, "a check that leaves something running");
  rickshaw(root, "part", "24", "1");
  const started = Date.now();
  const done = rickshaw(work(root, "GH-24-p1"), "done");
  assert.equal(done.code, 0, done.err);
  assert.match(done.out, /SKIPPED one/);
  assert.ok(Date.now() - started < 13_000);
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

const namesIn = (text) => [...text.matchAll(/^(GH-\d+-p\d+) /gm)].map((found) => found[1]);

test("status without an ID lists the parts of all items, from any checkout", (t) => {
  const root = planned(t, { maxParts: 10, skipped: "SKIPPED" });
  planSecond(root);
  assert.equal(rickshaw(root, "status").out.trim(), "0 of 10 part slots in use\nNo parts.");
  rickshaw(root, "part", "25", "1");
  rickshaw(root, "part", "24", "2");
  rickshaw(root, "part", "24", "1");
  rickshaw(root, "part", "24", "3");
  rickshaw(root, "part", "24", "4");
  rickshaw(work(root, "GH-24-p1"), "done");
  git(root, "merge", "-q", "--no-ff", "-m", "land", "ready/GH-24-p1");
  rickshaw(treeOf(root, "GH-24-p2"), "blocked", "Which colour?");
  rickshaw(work(root, "GH-24-p3"), "done");
  git(root, "config", "--local", "branch.ready/GH-24-p3.description", "test x SKIPPED");

  for (const cwd of [root, treeOf(root, "GH-24-p4"), treeOf(root, "GH-25-p1")]) {
    const result = rickshaw(cwd, "status");
    assert.equal(result.code, 0, result.err);
    assert.deepEqual(namesIn(result.out), ["GH-24-p1", "GH-24-p2", "GH-24-p3", "GH-24-p4", "GH-25-p1"]);
    assert.match(result.out, /GH-24-p1 {2}landed/);
    assert.match(result.out, /GH-24-p2 {2}blocked: Which colour\?/);
    assert.match(result.out, /GH-24-p3 {2}ready[^\n]*skipped[^\n]*\r?\n {4}test x SKIPPED/);
    assert.match(result.out, /GH-24-p4 {2}running/);
    assert.match(result.out, /GH-25-p1 {2}running/);
  }
});

test("status and wait without an ID leave out parts that are left over", async (t) => {
  const root = planned(t);
  planSecond(root);
  rickshaw(root, "part", "25", "1", "--branch-only");
  git(root, "switch", "-q", "GH-25-image");
  const file = path.join(root, "docs/items/GH-25.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  commit(root, "outcome");
  git(root, "switch", "-q", "GH-24-link");
  assert.deepEqual(namesIn(rickshaw(root, "status").out), ["GH-25-p1"]);
  git(root, "branch", "-f", "main", "GH-25-image");
  assert.equal(rickshaw(root, "status").out.trim(), "0 of 3 part slots in use\nNo parts.");
  const waited = rickshaw(root, "wait", "--timeout", "0.01");
  assert.equal(waited.code, 1);
  assert.match(waited.err, /no parts/);

  // The item's branch is gone, but the part's is still here.
  git(root, "branch", "-f", "main", "GH-24-link");
  assert.deepEqual(namesIn(rickshaw(root, "status").out), ["GH-25-p1"]);
  git(root, "branch", "-D", "GH-25-image");
  assert.equal(rickshaw(root, "status").out.trim(), "0 of 3 part slots in use\nNo parts.");
  assert.equal(rickshaw(root, "wait").code, 1);
});

const slotsOf = (cwd) => rickshaw(cwd, "status").out.split(/\r?\n/)[0];

test("status without an ID says how many part slots are in use, counted as part counts them", (t) => {
  const root = planned(t, { maxParts: 4 });
  planSecond(root);
  rickshaw(root, "part", "24", "1");
  rickshaw(root, "part", "24", "2");
  rickshaw(root, "part", "24", "3");
  rickshaw(root, "part", "25", "1");
  rickshaw(work(root, "GH-24-p1"), "done");
  rickshaw(treeOf(root, "GH-24-p2"), "blocked", "Which colour?");
  // Running, ready and blocked all take a slot, as the refusal of another part shows.
  for (const cwd of [root, treeOf(root, "GH-24-p3"), treeOf(root, "GH-25-p1")]) assert.equal(slotsOf(cwd), "4 of 4 part slots in use");
  assert.match(rickshaw(root, "part", "24", "4").err, /limit/);

  git(root, "merge", "-q", "--no-ff", "-m", "land", "ready/GH-24-p1");
  assert.equal(slotsOf(root), "3 of 4 part slots in use");
  assert.doesNotMatch(rickshaw(root, "status", "24").out, /slot/);

  // GH-25 is finished, and its part is left over.
  git(root, "switch", "-q", "GH-25-image");
  const file = path.join(root, "docs/items/GH-25.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  commit(root, "outcome");
  git(root, "switch", "-q", "GH-24-link");
  git(root, "branch", "-f", "main", "GH-25-image");
  assert.equal(slotsOf(root), "2 of 4 part slots in use");
});

test("with one part slot, status speaks of one slot", (t) => {
  const root = planned(t, { maxParts: 1 });
  assert.equal(slotsOf(root), "0 of 1 part slot in use");
  rickshaw(root, "part", "24", "1");
  assert.equal(slotsOf(root), "1 of 1 part slot in use");
});

test("wait without an ID returns for any part of any item", async (t) => {
  const root = planned(t);
  planSecond(root);
  assert.match(rickshaw(root, "wait").err, /no parts to wait for/);
  rickshaw(root, "part", "24", "1");
  rickshaw(root, "part", "25", "1");
  const timedOut = rickshaw(root, "wait", "--timeout", "0.01");
  assert.equal(timedOut.code, 3);
  assert.deepEqual(namesIn(timedOut.out), ["GH-24-p1", "GH-25-p1"]);

  rickshaw(work(root, "GH-25-p1"), "done");
  for (const args of [[], ["--any"]]) {
    const ready = rickshaw(treeOf(root, "GH-24-p1"), "wait", ...args, "--timeout", "0.01");
    assert.equal(ready.code, 0, ready.err);
    assert.match(ready.out, /GH-24-p1 {2}running[\s\S]*GH-25-p1 {2}ready/);
  }
  rickshaw(treeOf(root, "GH-24-p1"), "blocked", "Which colour?");
  assert.equal(rickshaw(root, "wait").code, 2);

  git(root, "switch", "-q", "GH-25-image");
  git(root, "merge", "-q", "--no-ff", "-m", "land", "ready/GH-25-p1");
  git(root, "switch", "-q", "GH-24-link");
  git(root, "branch", "-D", "blocked/GH-24-p1");
  rickshaw(work(root, "GH-24-p1"), "done");
  git(root, "merge", "-q", "--no-ff", "-m", "land", "ready/GH-24-p1");
  const landed = rickshaw(root, "wait", "--timeout", "0.01");
  assert.equal(landed.code, 0, landed.err);
  assert.match(landed.out, /GH-24-p1 {2}landed[\s\S]*GH-25-p1 {2}landed/);
});

test("wait without an ID notices a part that is started while it waits", async (t) => {
  const root = planned(t);
  planSecond(root);
  rickshaw(root, "part", "24", "1");
  let finished = false;
  const waiting = rickshawLater(root, "wait").then((result) => ((finished = true), result));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  assert.equal(finished, false);
  rickshaw(root, "part", "25", "1");
  rickshaw(work(root, "GH-25-p1"), "done");
  const result = await waiting;
  assert.equal(result.code, 0);
  assert.match(result.out, /GH-25-p1 {2}ready/);
});

test("status and wait take at most one item", (t) => {
  const root = planned(t);
  for (const command of ["status", "wait"]) {
    const result = rickshaw(root, command, "24", "25");
    assert.equal(result.code, 1);
    assert.match(result.err, /at most one item/);
  }
});

/** Moves everything a part has, its reflog included, two hours into the past. */
function age(root, part, tree = treeOf(root, part)) {
  const log = path.join(root, ".git/logs/refs/heads", part);
  const past = Math.floor(Date.now() / 1000) - 7230;
  fs.writeFileSync(log, fs.readFileSync(log, "utf8").replace(/> \d+ /g, `> ${past} `));
  for (const entry of ["", ...fs.readdirSync(tree, { recursive: true })]) fs.utimesSync(path.join(tree, entry), past, past);
}

const lineOf = (root, part) => rickshaw(root, "status", "24").out.split(/\r?\n/).find((line) => line.startsWith(part));
const OLD = "GH-24-p1  running (not started by Rickshaw; last change 2 hours ago)";
const NEW = "GH-24-p1  running (not started by Rickshaw; last change less than a minute ago)";

test("a worker that Rickshaw did not start is shown with its last change, by status and wait", (t) => {
  const root = planned(t);
  // The part starts from an old commit, and that is not when it was last changed.
  execFileSync("git", ["commit", "-q", "--amend", "--no-edit"], { cwd: root, env: { ...process.env, GIT_COMMITTER_DATE: "2020-01-01T00:00:00Z" } });
  assert.match(git(root, "log", "-1", "--format=%cI"), /^2020/);
  rickshaw(root, "part", "24", "1");
  const tree = treeOf(root, "GH-24-p1");
  assert.equal(lineOf(root, "GH-24-p1"), NEW);
  fs.appendFileSync(path.join(root, ".git/info/exclude"), "ignored.log\n");
  const changes = {
    "a changed file": () => write(tree, "check.mjs", "// changed\n"),
    "a new file in a new folder": () => write(tree, "new/ä file.txt", "new"),
    "a changed file in a folder that git does not know": () => fs.appendFileSync(path.join(tree, "new/ä file.txt"), "more"),
    "a deleted file": () => fs.rmSync(path.join(tree, ITEM)),
    "a commit": () => commit(tree, "work"),
  };
  for (const [name, change] of Object.entries(changes)) {
    age(root, "GH-24-p1");
    assert.equal(lineOf(root, "GH-24-p1"), OLD, name);
    change();
    // Only the commit itself is new.
    if (name === "a commit") for (const entry of fs.readdirSync(tree)) fs.utimesSync(path.join(tree, entry), 1, 1);
    assert.equal(lineOf(root, "GH-24-p1"), NEW, name);
  }
  age(root, "GH-24-p1");
  write(tree, "ignored.log", "x");
  assert.equal(lineOf(root, "GH-24-p1"), OLD);
  const waited = rickshaw(root, "wait", "24", "--timeout", "0.01");
  assert.equal(waited.code, 3);
  assert.ok(waited.out.includes(OLD), waited.out);
});

test("without a reflog, the last change is that of the last commit", (t) => {
  const root = planned(t);
  git(root, "config", "core.logAllRefUpdates", "false");
  rickshaw(root, "part", "24", "1");
  assert.equal(fs.existsSync(path.join(root, ".git/logs/refs/heads/GH-24-p1")), false);
  assert.equal(lineOf(root, "GH-24-p1"), NEW);
});

test("the last change is that of the worktree a tool made, and a missing worktree is named", (t) => {
  const root = planned(t);
  rickshaw(root, "part", "24", "1", "--branch-only");
  assert.equal(lineOf(root, "GH-24-p1"), "GH-24-p1  running (not started by Rickshaw; no worktree has its branch checked out, and the branch last changed less than a minute ago)");
  const own = path.join(path.dirname(root), "kilo");
  git(root, "worktree", "add", "-q", own, "GH-24-p1");
  age(root, "GH-24-p1", own);
  assert.equal(lineOf(root, "GH-24-p1"), OLD);
  write(own, "a.txt", "a");
  assert.equal(lineOf(root, "GH-24-p1"), NEW);

  fs.rmSync(path.join(own, ".git"));
  assert.equal(lineOf(root, "GH-24-p1"), `GH-24-p1  running (not started by Rickshaw; its worktree cannot be read: ${own})`);
  fs.rmSync(own, { recursive: true });
  assert.equal(lineOf(root, "GH-24-p1"), `GH-24-p1  running (not started by Rickshaw; its worktree is gone: ${own})`);
});

test("a worktree in an unusual state never hides what the other parts say", (t) => {
  const root = planned(t);
  write(root, "folder/a.txt", "a");
  commit(root, "a folder");
  rickshaw(root, "part", "24", "1");
  rickshaw(root, "part", "24", "2");
  rickshaw(treeOf(root, "GH-24-p2"), "blocked", "Which colour?");
  const tree = treeOf(root, "GH-24-p1");
  const isShown = (expected) => {
    const waited = rickshaw(root, "wait", "24");
    assert.equal(waited.code, 2, waited.err);
    assert.match(waited.out, /GH-24-p2 {2}blocked: Which colour/);
    assert.ok(waited.out.includes(expected), waited.out);
  };

  fs.rmSync(path.join(tree, "folder"), { recursive: true });
  write(tree, "folder", "now a file");
  isShown(NEW);

  // A date in the future says nothing about when the file was changed.
  age(root, "GH-24-p1");
  fs.utimesSync(path.join(tree, "folder"), 4e9, 4e9);
  isShown(OLD);

  git(tree, "switch", "-q", "--detach");
  isShown("GH-24-p1  running (not started by Rickshaw; no worktree has its branch checked out, and the branch last changed 2 hours ago)");
  git(tree, "switch", "-q", "GH-24-p1");

  const ref = path.join(root, ".git/refs/heads/GH-24-p1");
  const commitOf = fs.readFileSync(ref, "utf8");
  fs.writeFileSync(ref, `${"1".repeat(40)}\n`);
  isShown("GH-24-p1  running (not started by Rickshaw; its branch cannot be read)");
  fs.writeFileSync(ref, commitOf);

  // Not for root, who may read everything.
  if (process.platform === "win32" || process.getuid() === 0) return;
  write(tree, "closed/a.txt", "a");
  fs.chmodSync(path.join(tree, "closed"), 0o444);
  try {
    isShown(OLD);
  } finally {
    fs.chmodSync(path.join(tree, "closed"), 0o755);
  }
  fs.chmodSync(tree, 0);
  try {
    isShown(`GH-24-p1  running (not started by Rickshaw; its worktree cannot be read: ${tree})`);
  } finally {
    fs.chmodSync(tree, 0o755);
  }
});

test("a worktree inside the project that lost its .git file is not mistaken for the project", (t) => {
  const root = planned(t);
  rickshaw(root, "part", "24", "1", "--branch-only");
  const own = path.join(root, ".tool", "tree");
  git(root, "worktree", "add", "-q", own, "GH-24-p1");
  fs.rmSync(path.join(own, ".git"));
  assert.equal(lineOf(root, "GH-24-p1"), `GH-24-p1  running (not started by Rickshaw; its worktree cannot be read: ${own})`);
});
