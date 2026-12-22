import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fakeTool, git, planned, rickshaw, treeOf, write } from "./helpers.mjs";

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
