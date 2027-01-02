import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Git } from "../lib/git.mjs";
import { familyOf, readRun, stopRun } from "../lib/launch.mjs";
import { blockedBranch, newRound, readState, readyBranch } from "../lib/parts.mjs";
import { fakeTool, git, planSecond, planned, rickshaw, rickshawLater, treeOf, untilWorkersEnded, write } from "./helpers.mjs";

const GLM = { tool: "kilo", model: "zai/glm-flash", commands: ["pnpm *"] };
const settings = (worker = {}) => ({ workers: { glm: { ...GLM, ...worker } } });
const WORKS = `
fs.writeFileSync("seen.json", JSON.stringify({ prompt, pwd: process.env.PWD, args: process.argv.slice(2), config: JSON.parse(process.env.KILO_CONFIG_CONTENT) }));
git("add", "-A");
git("commit", "-q", "-m", "work");
rickshaw("done");
`;

test("a worker is started in its worktree, and the lead hears when it is done", (t) => {
  fakeTool(t, "kilo", WORKS);
  const root = planned(t, settings());
  const started = rickshaw(root, "part", "24", "1", "--worker", "glm");
  assert.equal(started.code, 0, started.err);
  assert.match(started.out, /glm has started on GH-24-p1/);
  const waited = rickshaw(root, "wait", "24", "--timeout", "0.5");
  assert.equal(waited.code, 0, waited.out + waited.err);

  const seen = JSON.parse(fs.readFileSync(path.join(treeOf(root, "GH-24-p1"), "seen.json"), "utf8"));
  assert.equal(seen.pwd, treeOf(root, "GH-24-p1"));
  assert.match(seen.prompt, /worker for part 1 of GH-24[\s\S]*pnpm \*[\s\S]*one plain command at a time/);
  assert.equal(seen.args[seen.args.indexOf("-m") + 1], "zai/glm-flash");
  assert.ok(!seen.args.includes("--auto"));
  const { permission } = seen.config.agent[seen.args[seen.args.indexOf("--agent") + 1]];
  assert.deepEqual([Object.keys(permission)[0], permission["*"]], ["*", "deny"]);
  assert.deepEqual([Object.keys(permission.bash)[0], permission.bash["*"]], ["*", "deny"]);
  assert.equal(permission.bash["pnpm *"], "allow");
  assert.equal(permission.bash["rickshaw done*"], "allow");
  assert.equal(Object.keys(permission.bash).some((pattern) => pattern.startsWith("git push")), false);
});

const RECORDS = `
const args = process.argv.slice(2);
const settings = JSON.parse(fs.readFileSync(args[args.indexOf("--settings") + 1], "utf8"));
fs.writeFileSync("seen.json", JSON.stringify({ prompt, args, settings }));
git("add", "-A");
git("commit", "-q", "-m", "work");
rickshaw("done");
`;

for (const { tool, model, promptOf, allowed, refused } of [
  { tool: "claude", model: "sonnet", promptOf: (seen) => seen.prompt, allowed: ["Edit", "Bash(git commit:*)", "Bash(pnpm:*)", "Bash(git branch --show-current)"], refused: ["Bash(git push:*)", "WebFetch"] },
  { tool: "agy", model: "Gemini 4 Hydrogen", promptOf: (seen) => seen.args[seen.args.indexOf("-p") + 1], allowed: ["command(git commit)", "command(pnpm)", "command(git branch --show-current)"], refused: ["command(git push)", "mcp(*)"] },
]) {
  test(`${tool} gets the prompt, the model and rules for this run only`, (t) => {
    fakeTool(t, tool, RECORDS);
    const root = planned(t, { workers: { helper: { tool, model, commands: ["pnpm *"] } } });
    const started = rickshaw(root, "part", "24", "1", "--worker", "helper");
    assert.equal(started.code, 0, started.err);
    assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 0);
    const seen = JSON.parse(fs.readFileSync(path.join(treeOf(root, "GH-24-p1"), "seen.json"), "utf8"));
    assert.match(promptOf(seen), /worker for part 1 of GH-24/);
    assert.equal(seen.args[seen.args.indexOf("--model") + 1], model);
    for (const rule of allowed) assert.ok(seen.settings.permissions.allow.includes(rule), rule);
    for (const rule of refused) assert.ok(seen.settings.permissions.deny.includes(rule), rule);
    assert.equal(seen.args.some((arg) => arg.includes("dangerously")), false);
  });
}

test("a worker that stops without a signal is reported with its log, and can be started again", (t) => {
  fakeTool(t, "kilo", `if (!prompt.includes("Carry on")) { console.log("quota used up"); process.exit(7); }${WORKS}`);
  const root = planned(t, settings());
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  const waited = rickshaw(root, "wait", "24", "--timeout", "0.5");
  assert.equal(waited.code, 2);
  assert.match(waited.out, /glm worker stopped without a signal: it ended with exit code 7/);
  assert.match(fs.readFileSync(/Its log: (.+)$/m.exec(waited.out)[1], "utf8"), /quota used up/);

  write(root, "../answer.md", "Carry on.");
  assert.equal(rickshaw(root, "return", "GH-24-p1", "../answer.md", "--worker", "glm").code, 0);
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 0);
});

const CLAUDE_EVENTS = [
  { type: "system", subtype: "init", session_id: "abc-1" },
  { type: "assistant", message: { content: [{ type: "text", text: "Reading \u001b[31mfirst\u001b[0m." }, { type: "tool_use", name: "Bash", input: { command: "pnpm verify" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", content: "refused:\nno commit", is_error: true }] } },
  { type: "assistant", message: { content: null } },
  { type: "result", subtype: "success", is_error: false, result: "Reading first." },
];
const AGY_EVENTS = [
  { event: "step_update", step_update: { step_type: "agent_response", state: "ACTIVE", text_delta: "Reading " } },
  { event: "step_update", step_update: { step_type: "agent_response", state: "DONE", text_delta: "first." } },
  { event: "step_update", step_update: { step_type: "tool", state: "ACTIVE", tool_name: "run_command", tool_info: { parameters: { CommandLine: "pnpm verify" } } } },
  { event: "step_update", step_update: { step_type: "tool", state: "ERROR", tool_name: "run_command", tool_info: { error: { message: "refused:\nno commit" } } } },
  { event: "result", result: { status: "SUCCESS", response: "", denied_actions: [{ action: "command", display_name: "Bash" }] } },
];

for (const { tool, name, events, expected } of [
  { tool: "claude", name: "Bash", events: CLAUDE_EVENTS, expected: [/claude --resume abc-1/] },
  { tool: "agy", name: "run_command", events: AGY_EVENTS, expected: [/may not do: Bash/] },
]) {
  test(`watch shows the steps of a ${tool} worker while it works, and ends when it stops`, async (t) => {
    // It works until the test lets it go, so the first lines can only have been seen live.
    fakeTool(t, tool, `for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event));
console.log("not an event");
const wait = setInterval(() => { if (fs.existsSync("go")) { clearInterval(wait); console.log("the end"); } }, 50);`);
    const root = planned(t, { workers: { helper: { tool, model: "m", commands: [] } } });
    assert.match(rickshaw(root, "part", "24", "1", "--worker", "helper").out, /rickshaw watch GH-24/);
    let live = "";
    const { code, out } = await rickshawLater(root, "watch", "24", (text) => {
      live = text;
      if (text.includes("not an event")) fs.writeFileSync(path.join(treeOf(root, "GH-24-p1"), "go"), "");
    });
    assert.equal(code, 0);
    assert.ok(live);
    const lines = out.split("\n").map((line) => line.replace(/^(p1 {2})\d\d:\d\d:\d\d /, "$1"));
    for (const line of ["p1  Reading first.", `p1  > ${name}: pnpm verify`, "p1  ! refused: no commit", "p1  not an event", "p1  the end"]) {
      assert.equal(lines.filter((one) => one === line).length, 1, `${line}\n${out}`);
    }
    for (const pattern of expected) assert.match(out, pattern);
    assert.match(out, /No started worker is running\.\nGH-24-p1 {2}blocked: The helper worker stopped without a signal/);
  });
}

test("watch leaves out parts that have landed", (t) => {
  fakeTool(t, "kilo", `console.log("old news");${WORKS}`);
  const root = planned(t, settings());
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  rickshaw(root, "wait", "24", "--timeout", "0.5");
  assert.match(rickshaw(root, "watch", "24").out, /old news[\s\S]*GH-24-p1 {2}ready/);
  git(root, "merge", "-q", "--no-ff", "-m", "land", "ready/GH-24-p1");
  const { out } = rickshaw(root, "watch", "24");
  assert.doesNotMatch(out, /old news/);
  assert.match(out, /GH-24-p1 {2}landed/);
});

/** Works until the test writes `go` in its worktree. */
const WAITS = `console.log("working on " + (prompt.includes("GH-24") ? "24" : "25"));
for (let i = 0; i < 1200 && !fs.existsSync("go"); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
console.log("the end");`;
const twoWorkers = { workers: { glm: GLM, other: GLM } };
/** A log line without the time that stands before it. */
const untimed = (line) => line.replace(/^(GH-\d+-p\d+ {2})\d\d:\d\d:\d\d /, "$1");
const hasLine = (out, line) => out.split("\n").map(untimed).includes(line);
const release = (root, ...parts) => {
  for (const part of parts) write(treeOf(root, part), "go", "");
};

test("watch without an ID follows the workers of all items, and names each part in full", async (t) => {
  fakeTool(t, "kilo", WAITS);
  const root = planned(t, twoWorkers);
  planSecond(root);
  assert.equal(rickshaw(root, "part", "24", "1", "--worker", "glm").code, 0);
  assert.equal(rickshaw(root, "part", "25", "1", "--worker", "other").code, 0);
  let isReleased = false;
  const { code, out, err } = await rickshawLater(root, "watch", (text) => {
    if (isReleased || !text.includes("working on 24") || !text.includes("working on 25")) return;
    isReleased = true;
    release(root, "GH-24-p1", "GH-25-p1");
  });
  assert.equal(code, 0, err);
  const lines = out.split("\n").map(untimed);
  for (const line of ["GH-24-p1  working on 24", "GH-24-p1  the end", "GH-25-p1  working on 25", "GH-25-p1  the end"]) {
    assert.equal(lines.filter((one) => one === line).length, 1, `${line}\n${out}`);
  }
  assert.match(out, /^GH-24-p1 {2}glm, started \d\d:\d\d:\d\d$/m);
  assert.match(out, /^GH-25-p1 {2}other, started \d\d:\d\d:\d\d$/m);
  assert.doesNotMatch(out, /^p1 /m);
  assert.match(out, /No started worker is running\.\nGH-24-p1 {2}blocked: [^\n]*\nGH-25-p1 {2}blocked: /);
});

test("watch without an ID picks up a worker that is started on another item while it watches", async (t) => {
  fakeTool(t, "kilo", WAITS);
  const root = planned(t, twoWorkers);
  planSecond(root);
  assert.equal(rickshaw(root, "part", "24", "1", "--worker", "glm").code, 0);
  let isStarted = false;
  let isReleased = false;
  const { code, out, err } = await rickshawLater(root, "watch", (text) => {
    if (!isStarted && hasLine(text, "GH-24-p1  working on 24")) {
      isStarted = true;
      assert.equal(rickshaw(root, "part", "25", "1", "--worker", "other").code, 0);
    }
    if (!isReleased && hasLine(text, "GH-25-p1  working on 25")) {
      isReleased = true;
      release(root, "GH-24-p1", "GH-25-p1");
    }
  });
  assert.equal(code, 0, err);
  assert.ok(hasLine(out, "GH-25-p1  the end"), out);
});

test("watch without an ID leaves out parts that have landed or are left over", (t) => {
  fakeTool(t, "kilo", `console.log("old news");${WORKS}`);
  const root = planned(t, settings());
  planSecond(root);
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  rickshaw(root, "wait", "24", "--timeout", "0.5");
  // watch ends when the worker has stopped, so that the next one may start.
  assert.match(rickshaw(root, "watch").out, /GH-24-p1 {2}[\d:]+ old news[\s\S]*GH-24-p1 {2}ready/);
  git(root, "merge", "-q", "--no-ff", "-m", "land", "ready/GH-24-p1");
  rickshaw(root, "part", "25", "1", "--branch-only");
  const landed = rickshaw(root, "watch").out;
  assert.doesNotMatch(landed, /old news/);
  assert.match(landed, /GH-24-p1 {2}landed[^\n]*\nGH-25-p1 {2}running/);

  // GH-25 is finished, and its part is left over.
  git(root, "switch", "-q", "GH-25-image");
  const file = path.join(root, "docs/items/GH-25.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  git(root, "commit", "-qam", "outcome");
  git(root, "switch", "-q", "GH-24-link");
  git(root, "branch", "-f", "main", "GH-25-image");
  const { code, out } = rickshaw(root, "watch");
  assert.equal(code, 0);
  assert.match(out, /GH-24-p1 {2}landed/);
  assert.doesNotMatch(out, /GH-25/);
});

test("watch without an ID says so when there are no parts, and takes at most one item", (t) => {
  const root = planned(t);
  planSecond(root);
  assert.match(rickshaw(root, "watch").err, /There are no parts yet/);
  const two = rickshaw(root, "watch", "24", "25");
  assert.equal(two.code, 1);
  assert.match(two.err, /at most one item/);

  // Only a left-over part is there.
  rickshaw(root, "part", "25", "1", "--branch-only");
  git(root, "switch", "-q", "GH-25-image");
  const file = path.join(root, "docs/items/GH-25.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  git(root, "commit", "-qam", "outcome");
  git(root, "switch", "-q", "GH-24-link");
  git(root, "branch", "-f", "main", "GH-25-image");
  const refused = rickshaw(root, "watch");
  assert.equal(refused.code, 1);
  assert.match(refused.err, /There are no parts yet/);
});

test("a worker that left something running still counts as stopped", { skip: process.platform === "win32" }, (t) => {
  fakeTool(t, "kilo", `const { spawn } = await import("node:child_process");
spawn("sleep", ["20"], { stdio: "inherit", detached: true }).unref();
console.log("bye");`);
  const root = planned(t, settings());
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  const waited = rickshaw(root, "wait", "24", "--timeout", "0.2");
  assert.equal(waited.code, 2, waited.out);
  assert.match(waited.out, /ended with exit code 0/);
});

test("watch says so when there is nothing to watch", (t) => {
  const root = planned(t);
  assert.match(rickshaw(root, "watch", "24").err, /no parts yet/);
  rickshaw(root, "part", "24", "1");
  assert.match(rickshaw(root, "watch", "24").out, /No started worker is running\.\nGH-24-p1 {2}running/);
});

test("a worker that runs too long is stopped", (t) => {
  fakeTool(t, "kilo", 'fs.writeFileSync("pid", String(process.pid)); setTimeout(() => {}, 60_000);');
  const root = planned(t, settings({ timeout: 0.25 }));
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  const waited = rickshaw(root, "wait", "24", "--timeout", "0.5");
  assert.equal(waited.code, 2);
  assert.match(waited.out, /longer than 0\.25 minutes/);
  const pid = Number(fs.readFileSync(path.join(treeOf(root, "GH-24-p1"), "pid"), "utf8"));
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("only as many workers run at once as the settings allow, and mistakes create nothing", (t) => {
  // It works until the test lets it go, however slow the computer is.
  fakeTool(t, "kilo", 'for (let i = 0; i < 1200 && !fs.existsSync("go"); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));');
  const root = planned(t, settings());
  assert.match(rickshaw(root, "part", "24", "1", "--worker", "gpt").err, /There is: glm/);
  assert.match(rickshaw(root, "part", "24", "1", "--worker", "glm", "--branch-only").err, /--branch-only/);
  assert.equal(git(root, "branch", "--list", "GH-24-p*"), "");
  assert.equal(rickshaw(root, "part", "24", "1", "--worker", "glm").code, 0);
  assert.match(rickshaw(root, "status", "24").out, /running \(glm, since/);
  assert.match(rickshaw(root, "part", "24", "2", "--worker", "glm").err, /already working on GH-24-p1/);
  assert.equal(git(root, "branch", "--list", "GH-24-p2"), "");
  write(treeOf(root, "GH-24-p1"), "go", "");
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 2);
});

test("a worker's limit counts the parts of all items, for part and for return", (t) => {
  // The worker of GH-24 stops with a question. The one of GH-25 works until the test lets it go.
  fakeTool(t, "kilo", `if (prompt.includes("GH-24")) rickshaw("blocked", "Which colour?");
else for (let i = 0; i < 1200 && !fs.existsSync("go"); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));`);
  const root = planned(t, settings());
  planSecond(root);
  assert.equal(rickshaw(root, "part", "24", "1", "--worker", "glm").code, 0);
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 2);
  // The worker may still be saying its last words. watch ends when it has stopped.
  rickshaw(root, "watch", "24");
  const before = rickshaw(root, "status", "24").out;
  assert.match(before, /Which colour/);
  write(root, "../answer.md", "Blue.");
  const started = rickshaw(root, "part", "25", "1", "--worker", "glm");
  assert.equal(started.code, 0, started.err);

  const part = rickshaw(root, "part", "24", "2", "--worker", "glm");
  assert.match(part.err, /already working on GH-25-p1/);
  assert.equal(git(root, "branch", "--list", "GH-24-p2"), "");
  assert.match(rickshaw(root, "return", "GH-24-p1", "../answer.md", "--worker", "glm").err, /already working on GH-25-p1/);
  assert.equal(rickshaw(root, "status", "24").out, before);

  // Without its branch, a part is over, whatever its files say.
  git(root, "worktree", "remove", "--force", treeOf(root, "GH-24-p1"));
  write(treeOf(root, "GH-25-p1"), "go", "");
  assert.equal(rickshaw(root, "wait", "25", "--timeout", "0.5").code, 2);
  const file = path.join(root, ".git/rickshaw/GH-25-p1.json");
  const { ended, reason, ...run } = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...run, pid: process.pid }));
  assert.match(rickshaw(root, "part", "24", "2", "--worker", "glm").err, /already working on GH-25-p1/);
  git(root, "worktree", "remove", "--force", treeOf(root, "GH-25-p1"));
  git(root, "branch", "-D", "GH-25-p1");
  assert.equal(rickshaw(root, "part", "24", "2", "--worker", "glm").code, 0);
  // Its folder can be removed only when it has stopped.
  assert.match(rickshaw(root, "watch", "24").out, /GH-24-p2 {2}blocked/);
});

test("a worker's state that is being written at this moment is read again, and a damaged one is explained", (t) => {
  const root = planned(t);
  const file = path.join(root, ".git/rickshaw/GH-24-p1.json");
  write(root, ".git/rickshaw/GH-24-p1.json", JSON.stringify({ pid: 1, worker: "glm", started: "now", ended: "now" }));
  const project = Git.open(root);
  const read = fs.readFileSync;
  let looks = 0;
  const mock = t.mock.method(fs, "readFileSync", (name, ...rest) => {
    if (name !== file) return read(name, ...rest);
    looks += 1;
    return ["", '{"pid":'][looks - 1] ?? read(name, ...rest);
  });
  assert.equal(readRun(project, "GH-24-p1").worker, "glm");
  assert.equal(looks, 3);
  mock.mock.restore();
  fs.writeFileSync(file, "{");
  assert.throws(() => readRun(project, "GH-24-p1"), /GH-24-p1\.json cannot be read[\s\S]*delete the file[\s\S]*rickshaw blocked/);
});

test("a worker that ends while its state is read is reported with the real reason", (t) => {
  const root = planned(t);
  const file = path.join(root, ".git/rickshaw/GH-24-p1.json");
  const project = Git.open(root);
  const lost = { pid: 2 ** 30, worker: "glm", started: "now" };
  const kill = process.kill;
  // Changes the state after it was read, and before the process is looked at.
  const readWhile = (change) => {
    write(root, ".git/rickshaw/GH-24-p1.json", JSON.stringify(lost));
    let isChanged = false;
    const mock = t.mock.method(process, "kill", (...args) => {
      if (!isChanged) change();
      isChanged = true;
      return kill.apply(process, args);
    });
    const run = readRun(project, "GH-24-p1");
    mock.mock.restore();
    assert.ok(isChanged);
    return run;
  };

  const ended = readWhile(() => fs.writeFileSync(file, JSON.stringify({ ...lost, ended: "now", reason: "it ended with exit code 7", left: [] })));
  assert.deepEqual([ended.alive, ended.reason], [false, "it ended with exit code 7"]);
  assert.equal(readWhile(() => fs.rmSync(file)), null);
  const again = readWhile(() => fs.writeFileSync(file, JSON.stringify({ ...lost, pid: process.pid, started: "later" })));
  assert.deepEqual([again.alive, again.started], [true, "later"]);
  // Nobody wrote an end, so the process that watched the worker was ended itself.
  const interrupted = readWhile(() => {});
  assert.deepEqual([interrupted.alive, interrupted.reason], [false, "it was interrupted"]);
});

test("a signal that a worker gives just before it ends is noticed", (t) => {
  const root = planned(t);
  const project = Git.open(root);
  const state = { pid: 2 ** 30, worker: "glm", started: "now" };
  const branchCommit = project.branchCommit;
  // The worker signals and ends after both signals were looked for, and before its run is read.
  const readWhile = (signal) => {
    write(root, ".git/rickshaw/GH-24-p1.json", JSON.stringify({ ...state, pid: process.pid }));
    let isEnded = false;
    const mock = t.mock.method(project, "branchCommit", (name) => {
      const found = branchCommit.call(project, name);
      if (name === readyBranch("GH-24-p1") && !isEnded) {
        isEnded = true;
        signal();
        write(root, ".git/rickshaw/GH-24-p1.json", JSON.stringify({ ...state, ended: "now", reason: "it ended with exit code 0", left: [] }));
      }
      return found;
    });
    const read = readState(project, "GH-24-link", "GH-24-p1");
    mock.mock.restore();
    assert.ok(isEnded);
    return read;
  };

  const silent = readWhile(() => {});
  assert.equal(silent.state, "blocked");
  assert.match(silent.question, /^The glm worker stopped without a signal: it ended with exit code 0\. Its log: .*GH-24-p1\.log$/);

  const question = git(root, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "blocked: GH-24-p1", "-m", "Which colour?");
  assert.deepEqual(readWhile(() => git(root, "branch", blockedBranch("GH-24-p1"), question)), { state: "blocked", question: "Which colour?" });
  git(root, "branch", "-D", blockedBranch("GH-24-p1"));

  // A commit that the item does not have yet, so that the part is ready and not landed.
  const work = git(root, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "work");
  assert.deepEqual(readWhile(() => git(root, "branch", readyBranch("GH-24-p1"), work)), { state: "ready", commit: work });
});

test("a part that is sent back never looks as if its worker stopped without a signal", (t) => {
  const root = planned(t);
  const project = Git.open(root);
  const look = () => readState(project, "GH-24-link", "GH-24-p1");
  // Looks at the part, as another process could, after every file and every branch that the new round deletes.
  const lookDuring = (signal, commit) => {
    git(root, "branch", signal, commit);
    write(root, ".git/rickshaw/GH-24-p1.json", JSON.stringify({ pid: 2 ** 30, worker: "glm", started: "now", ended: "now", reason: "it ended with exit code 0", left: [] }));
    const seen = [look()];
    const { rmSync } = fs;
    const { out } = project;
    const mocks = [
      t.mock.method(fs, "rmSync", (...args) => {
        rmSync(...args);
        seen.push(look());
      }),
      t.mock.method(project, "out", (...args) => {
        const result = out.apply(project, args);
        if (args[0] === "branch" && args[1] === "-D") seen.push(look());
        return result;
      }),
    ];
    newRound(project, "GH-24-p1");
    for (const mock of mocks) mock.mock.restore();
    assert.ok(mocks[0].mock.callCount() > 0);
    assert.equal(project.branchCommit(signal), null);
    assert.deepEqual(look(), { state: "running", run: null });
    return seen;
  };
  const check = (seen, before) => {
    assert.deepEqual(seen.at(-1), { state: "running", run: null });
    for (const state of seen.slice(0, -1)) assert.deepEqual(state, before);
  };

  // A commit that the item does not have yet, so that the part is ready and not landed.
  const work = git(root, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "work");
  const question = git(root, "commit-tree", "HEAD^{tree}", "-p", "HEAD", "-m", "blocked: GH-24-p1", "-m", "Which colour?");
  const ready = lookDuring(readyBranch("GH-24-p1"), work);
  const blocked = lookDuring(blockedBranch("GH-24-p1"), question);
  check(ready, { state: "ready", commit: work });
  check(blocked, { state: "blocked", question: "Which colour?" });
});

test("a worker that another session started during the install is noticed, and the part can be started later", (t) => {
  fakeTool(t, "kilo", 'rickshaw("blocked", "begun");');
  const root = planned(t, { ...settings(), install: "node ../install.mjs" });
  planSecond(root);
  rickshaw(root, "part", "25", "1", "--branch-only");
  const other = path.join(root, ".git/rickshaw/GH-25-p1.json");
  const run = JSON.stringify({ pid: process.pid, worker: "glm", started: "now" });
  write(root, "../shop-worktrees/install.mjs", `import fs from "node:fs";
fs.mkdirSync(${JSON.stringify(path.dirname(other))}, { recursive: true });
fs.writeFileSync(${JSON.stringify(other)}, ${JSON.stringify(run)});`);
  git(root, "switch", "-q", "main");
  const refused = rickshaw(root, "part", "24", "1", "--worker", "glm");
  assert.equal(refused.code, 1);
  assert.match(refused.err, /already working on GH-25-p1[\s\S]*GH-24-p1 was created in .*no worker was started[\s\S]*rickshaw-worker/);

  // What the message says to do works.
  const tree = treeOf(root, "GH-24-p1");
  fs.rmSync(other);
  assert.equal(rickshaw(tree, "blocked", "no worker yet").code, 0);
  write(root, "../begin.md", "Begin.");
  const started = rickshaw(root, "return", "GH-24-p1", "../begin.md", "--worker", "glm");
  assert.equal(started.code, 0, started.err);
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 2);
  assert.match(rickshaw(root, "watch", "24").out, /begun/);
});

test("work on an item whose Outcome is on main already still counts", (t) => {
  fakeTool(t, "kilo", 'for (let i = 0; i < 1200 && !fs.existsSync("go"); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));');
  const root = planned(t, { ...settings(), maxParts: 1 });
  planSecond(root);
  const file = path.join(root, "docs/items/GH-24.md");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nDone.\n"));
  git(root, "commit", "-qam", "outcome");
  git(root, "branch", "-f", "main", "GH-24-link");
  assert.equal(rickshaw(root, "part", "24", "1", "--worker", "glm").code, 0);
  for (const id of ["24", "25"]) {
    assert.match(rickshaw(root, "part", id, "2", "--worker", "glm").err, /already working on GH-24-p1/);
    assert.match(rickshaw(root, "part", id, "2").err, /limit[\s\S]*GH-24-p1/);
  }
  write(treeOf(root, "GH-24-p1"), "go", "");
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 2);
  assert.match(rickshaw(root, "part", "25", "2").err, /limit[\s\S]*GH-24-p1/);
});

// A worker with two helpers that ignore a polite request to end, one of them in a group of its own.
const STUBBORN = `const { spawn } = await import("node:child_process");
const helper = 'process.on("SIGTERM", () => {}); console.log("up"); setInterval(() => {}, 1000);';
const helpers = [false, true].map((detached) => spawn(process.execPath, ["-e", helper], { detached, stdio: ["ignore", "pipe", "ignore"] }));
await Promise.all(helpers.map((one) => new Promise((resolve) => one.stdout.once("data", resolve))));
fs.writeFileSync("half.txt", "not committed");
fs.writeFileSync("pids.tmp", JSON.stringify([process.pid, ...helpers.map((one) => one.pid)]));
fs.renameSync("pids.tmp", "pids");
setInterval(() => {}, 1000);`;

/** The numbers of the worker and its helpers, once they are running. */
async function pidsOf(root, part) {
  const file = path.join(treeOf(root, part), "pids");
  for (let i = 0; i < 600 && !fs.existsSync(file); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

/** On Windows, taskkill returns once it has told the processes to end, and they are gone a moment later. */
async function assertGone(pids) {
  const isThere = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      if (error.code === "ESRCH") return false;
      throw error;
    }
  };
  const deadline = Date.now() + (process.platform === "win32" ? 5000 : 0);
  while (pids.some(isThere) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(pids.filter(isThere), []);
}

test("stop ends a worker and what it started, keeps its work, and the part can be sent back", async (t) => {
  fakeTool(t, "kilo", `if (prompt.includes("Carry on")) { rickshaw("blocked", "again"); process.exit(); }
fs.writeFileSync("done.txt", "committed"); git("add", "-A"); git("commit", "-q", "-m", "half");
${STUBBORN}`);
  const root = planned(t, settings());
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  const pids = await pidsOf(root, "GH-24-p1");
  write(root, "../answer.md", "Carry on.");
  assert.match(rickshaw(root, "return", "GH-24-p1", "../answer.md").err, /still running[\s\S]*rickshaw stop GH-24-p1/);

  const stopped = rickshaw(root, "stop", "GH-24-p1");
  assert.equal(stopped.code, 0, stopped.err);
  assert.match(stopped.out, /glm worker of GH-24-p1 has stopped[\s\S]*GH-24-p1 {2}blocked: .*it was stopped on request/);
  await assertGone(pids);
  const tree = treeOf(root, "GH-24-p1");
  assert.equal(fs.readFileSync(path.join(tree, "half.txt"), "utf8"), "not committed");
  assert.equal(git(tree, "log", "-1", "--format=%s"), "half");
  assert.match(rickshaw(root, "stop", "GH-24-p1").err, /not running any more.*stopped on request/);

  const back = rickshaw(root, "return", "GH-24-p1", "../answer.md", "--worker", "glm");
  assert.equal(back.code, 0, back.err);
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 2);
  assert.match(rickshaw(root, "watch", "24").out, /blocked: again/);
});

test("the time limit also ends helpers that ignore a polite request", async (t) => {
  fakeTool(t, "kilo", STUBBORN);
  const root = planned(t, settings({ timeout: 0.25 }));
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  const pids = await pidsOf(root, "GH-24-p1");
  assert.match(rickshaw(root, "wait", "24", "--timeout", "0.5").out, /longer than 0\.25 minutes/);
  await assertGone(pids);
});

test("a worker that has signalled keeps its signal when it is stopped", async (t) => {
  fakeTool(t, "kilo", `git("commit", "-q", "--allow-empty", "-m", "work"); rickshaw("done");
setInterval(() => {}, 1000);`);
  const root = planned(t, settings());
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 0);
  assert.match(rickshaw(root, "stop", "GH-24-p1").out, /has stopped[\s\S]*GH-24-p1 {2}ready at/);
});

test("stop never ends another process that has the recorded number", async (t) => {
  const root = planned(t);
  rickshaw(root, "part", "24", "1");
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  t.after(() => other.kill());
  const state = JSON.stringify({ pid: other.pid, worker: "glm", started: "now" });
  write(root, ".git/rickshaw/GH-24-p1.json", state);
  await assert.rejects(stopRun(Git.open(root), "GH-24-p1", { answer: 0.5 }), /Nothing was stopped, because process \d+ does not answer[\s\S]*not the process itself[\s\S]*delete .*GH-24-p1\.json[\s\S]*rickshaw blocked/);
  assert.equal(other.exitCode ?? other.signalCode, null);
  process.kill(other.pid, 0);
  assert.deepEqual(fs.readdirSync(path.join(root, ".git/rickshaw")), ["GH-24-p1.json"]);
  assert.equal(fs.readFileSync(path.join(root, ".git/rickshaw/GH-24-p1.json"), "utf8"), state);

  // What the message says to do works.
  fs.rmSync(path.join(root, ".git/rickshaw/GH-24-p1.json"));
  assert.equal(rickshaw(treeOf(root, "GH-24-p1"), "blocked", "its worker was lost").code, 0);
  write(root, "../answer.md", "Go on.");
  assert.equal(rickshaw(root, "return", "GH-24-p1", "../answer.md").code, 0);
});

test("stop says so when there is nothing to stop, and changes nothing", (t) => {
  const root = planned(t);
  assert.match(rickshaw(root, "stop").err, /Name one part/);
  assert.match(rickshaw(root, "stop", "GH-24-p1").err, /does not exist/);
  rickshaw(root, "part", "24", "1");
  const byHand = rickshaw(root, "stop", "GH-24-p1");
  assert.equal(byHand.code, 1);
  assert.match(byHand.err, /started no worker for GH-24-p1[\s\S]*stop it there/);
  assert.match(rickshaw(root, "status", "24").out, /GH-24-p1 {2}running/);
  // A number that no process has: the supervisor was ended from outside.
  write(root, ".git/rickshaw/GH-24-p1.json", JSON.stringify({ pid: 2 ** 30, worker: "glm", started: "now" }));
  assert.match(rickshaw(root, "stop", "GH-24-p1").err, /lost the glm worker[\s\S]*may still be running/);
});

test("the family of a worker is followed when parents end, and a number that was used again is left alone", () => {
  const one = (pid, parent, group, started = "a", isMarked = false) => ({ pid, parent, group, started, isMarked, isZombie: false });
  const family = new Map([[10, "a"]]);
  // 10 is the tool, 11 a helper in its group, 12 leads a group of its own, 13 is in that group, 20 only has the mark. 90 is a stranger.
  assert.deepEqual(familyOf([one(13, 12, 12), one(10, 5, 10), one(11, 10, 10), one(12, 10, 12), one(20, 1, 20, "a", true), one(90, 1, 90)], family).sort(), [10, 11, 12, 13, 20]);
  // 10, 12 and 20 have ended, 13 has started 14, and 11 waits to be cleared away.
  assert.deepEqual(familyOf([{ ...one(11, 1, 10), isZombie: true }, one(13, 1, 12), one(14, 13, 12, "b"), one(90, 1, 90)], family).sort(), [13, 14]);
  // A stranger has got the number 13, and has a child. Another one has got 12.
  assert.deepEqual(familyOf([one(13, 1, 13, "c"), one(15, 13, 13, "c"), one(12, 1, 12, "c"), one(90, 1, 90)], family), []);
});

test("a request to stop another run is left alone", async (t) => {
  fakeTool(t, "kilo", 'fs.writeFileSync("up", ""); for (let i = 0; i < 1200 && !fs.existsSync("go"); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));');
  const root = planned(t, settings());
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  const project = Git.open(root);
  const { pid } = readRun(project, "GH-24-p1");
  write(root, ".git/rickshaw/GH-24-p1.stop", JSON.stringify({ pid, started: "earlier" }));
  // Once the tool is up, its supervisor looks for requests twice a second.
  for (let i = 0; i < 600 && !fs.existsSync(path.join(treeOf(root, "GH-24-p1"), "up")); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  await new Promise((resolve) => setTimeout(resolve, 3000));
  assert.equal(readRun(project, "GH-24-p1").alive, true);
  write(treeOf(root, "GH-24-p1"), "go", "");
  assert.match(rickshaw(root, "wait", "24", "--timeout", "0.5").out, /ended with exit code 0/);
  assert.ok(fs.existsSync(path.join(root, ".git/rickshaw/GH-24-p1.stop")));
});

test("processes that could not be ended are named wherever the part is shown", (t) => {
  const root = planned(t);
  rickshaw(root, "part", "24", "1");
  write(root, ".git/rickshaw/GH-24-p1.json", JSON.stringify({ pid: 2 ** 30, worker: "glm", started: "now", ended: "now", reason: "it ran longer than 60 minutes", left: [4242] }));
  assert.match(rickshaw(root, "status", "24").out, /longer than 60 minutes, but these processes that it started could not be ended: 4242/);
  assert.match(rickshaw(root, "stop", "GH-24-p1").err, /not running any more[\s\S]*could not be ended: 4242/);
});

test("stop also ends a background program whose own parent has ended", { skip: process.platform !== "linux" }, async (t) => {
  fakeTool(t, "kilo", `const { spawnSync } = await import("node:child_process");
const { stdout } = spawnSync("setsid", ["sh", "-c", "sleep 60 >/dev/null 2>&1 & echo $!"], { encoding: "utf8" });
fs.writeFileSync("pids.tmp", JSON.stringify([process.pid, Number(stdout)]));
fs.renameSync("pids.tmp", "pids");
setInterval(() => {}, 1000);`);
  const root = planned(t, settings());
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  const pids = await pidsOf(root, "GH-24-p1");
  for (const pid of pids) process.kill(pid, 0);
  const stopped = rickshaw(root, "stop", "GH-24-p1");
  assert.equal(stopped.code, 0, stopped.err);
  await assertGone(pids);
});

test("the clean-up of these tests waits until a worker that has signalled has also ended", async (t) => {
  // After its signal, it works until the test lets it go.
  fakeTool(t, "kilo", `git("commit", "-q", "--allow-empty", "-m", "work"); rickshaw("done");
for (let i = 0; i < 1200 && !fs.existsSync("go"); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));`);
  const root = planned(t, settings());
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 0);
  const { pid } = readRun(Git.open(root), "GH-24-p1");
  let isOver = false;
  const over = untilWorkersEnded(root).then(() => (isOver = true));
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(isOver, false);
  process.kill(pid, 0);
  write(treeOf(root, "GH-24-p1"), "go", "");
  await over;
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});
