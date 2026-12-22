import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeTool, git, planned, rickshaw, rickshawLater, treeOf, write } from "./helpers.mjs";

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
  fakeTool(t, "kilo", "setTimeout(() => {}, 4000);");
  const root = planned(t, settings());
  assert.match(rickshaw(root, "part", "24", "1", "--worker", "gpt").err, /There is: glm/);
  assert.match(rickshaw(root, "part", "24", "1", "--worker", "glm", "--branch-only").err, /--branch-only/);
  assert.equal(git(root, "branch", "--list", "GH-24-p*"), "");
  assert.equal(rickshaw(root, "part", "24", "1", "--worker", "glm").code, 0);
  assert.match(rickshaw(root, "status", "24").out, /running \(glm, since/);
  assert.match(rickshaw(root, "part", "24", "2", "--worker", "glm").err, /already working on GH-24-p1/);
  assert.equal(git(root, "branch", "--list", "GH-24-p2"), "");
  assert.equal(rickshaw(root, "wait", "24", "--timeout", "0.5").code, 2);
});
