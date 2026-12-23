import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { Git } from "../lib/git.mjs";
import { readRun } from "../lib/launch.mjs";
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
  const root = planned(t, settings({ timeout: 0.03 }));
  rickshaw(root, "part", "24", "1", "--worker", "glm");
  const waited = rickshaw(root, "wait", "24", "--timeout", "0.5");
  assert.equal(waited.code, 2);
  assert.match(waited.out, /longer than 0\.03 minutes/);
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
