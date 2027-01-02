import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { checkConfig, loadConfig, worktreesDir } from "../lib/config.mjs";
import { SETTINGS, git, project, rickshaw, write } from "./helpers.mjs";

test("good settings get their defaults", () => {
  const config = checkConfig(SETTINGS);
  assert.equal(config.mainBranch, "main");
  assert.equal(config.itemsDir, "docs/items");
  assert.equal(config.maxParts, 3);
  assert.equal(worktreesDir(config, path.resolve("/a/shop")), path.resolve("/a/shop-worktrees"));
});

test("every problem in the settings is reported at once", () => {
  const bad = { verify: "<your command>", itemsDir: "../items", typo: 1, tracker: { type: "github-projects", owner: "a", repo: "b", columns: { Done: "x" } } };
  assert.throws(() => checkConfig(bad), (error) => {
    for (const part of ["typo", '"verify"', "itemsDir", "tracker.repo", "tracker.project", '"Done"']) assert.ok(error.message.includes(part), part);
    return true;
  });
});

test("a YouTrack key may be in mixed case, but holds only letters and digits", () => {
  const check = (key) => checkConfig({ ...SETTINGS, tracker: { type: "youtrack", url: "https://acme.youtrack.cloud", project: key } });
  for (const key of ["SHOP", "ShopClone1", "shop"]) assert.equal(check(key).tracker.project, key);
  for (const key of [undefined, "", "1Shop", "Shop-Clone", "Shop Clone", "Shop_1", "../Shop", "Shop.*"]) assert.throws(() => check(key), /"tracker\.project" must be the project's key exactly as YouTrack shows it/, String(key));
});

test("columns must be a list of names", () => {
  for (const columns of [null, "Done"]) assert.throws(() => checkConfig({ ...SETTINGS, tracker: { ...SETTINGS.tracker, columns } }), /"tracker\.columns" must be/);
});

test("the mark of a skipped check must be a text", () => {
  assert.equal(checkConfig(SETTINGS).skipped, null);
  assert.equal(checkConfig({ ...SETTINGS, skipped: "SKIPPED" }).skipped, "SKIPPED");
  for (const skipped of ["", " ", true, ["SKIPPED"], "<text>"]) assert.throws(() => checkConfig({ ...SETTINGS, skipped }), /"skipped" must be a text/, JSON.stringify(skipped));
});

test("optional skills must be a list of names that exist, and the message says which do", () => {
  assert.deepEqual(checkConfig(SETTINGS).skills, []);
  assert.deepEqual(checkConfig({ ...SETTINGS, skills: ["ui-check"] }).skills, ["ui-check"]);
  for (const skills of ["ui-check", null, { "ui-check": true }]) assert.throws(() => checkConfig({ ...SETTINGS, skills }), /"skills" must be a list such as \["ui-check"\]/);
  for (const name of ["ui-chek", "rickshaw-ui-check", "../ui-check", 1]) assert.throws(() => checkConfig({ ...SETTINGS, skills: ["ui-check", name] }), (error) => error.message.includes(`names ${JSON.stringify(name)}`) && /It has: ui-check\./.test(error.message));
});

test("maintainers must name someone, and releases must say who", () => {
  assert.equal(checkConfig(SETTINGS).maintainers, null);
  for (const releases of ["maintainers", "everyone"]) assert.equal(checkConfig({ ...SETTINGS, maintainers: ["ann"], releases }).releases, releases);
  for (const maintainers of [[], "ann", { ann: true }, [""], ["<tracker login>"], ["@ann"], ["ann lee"], [1]]) assert.throws(() => checkConfig({ ...SETTINGS, maintainers }), /"maintainers" must be a list/, JSON.stringify(maintainers));
  for (const releases of ["nobody", ["ann"], true]) assert.throws(() => checkConfig({ ...SETTINGS, maintainers: ["ann"], releases }), /"releases" must be "maintainers" or "everyone"/);
  assert.throws(() => checkConfig({ ...SETTINGS, releases: "maintainers" }), /"maintainers" does not say who/);
});

test("workers get safe defaults, and nothing in them can smuggle in a command", () => {
  const settings = (worker) => ({ ...SETTINGS, workers: { glm: { tool: "kilo", model: "zai/glm", ...worker } } });
  assert.deepEqual(checkConfig(settings({})).workers.glm, { tool: "kilo", model: "zai/glm", commands: [], timeout: 60, atOnce: 1 });
  for (const [worker, part] of [[{ model: "a/b & calc" }, "model"], [{ model: "glm" }, "model"], [{ tool: "sh" }, "tool"], [{ tool: "claude" }, "model"], [{ commands: ["pnpm * --force"] }, "commands"], [{ commands: "pnpm *" }, "commands"], [{ atOnce: 0 }, "atOnce"], [{ speed: 1 }, "speed"]]) {
    assert.throws(() => checkConfig(settings(worker)), new RegExp(`workers\\.glm\\.${part}`));
  }
});

test("each person's own workers come from the main checkout and cannot change project settings", (t) => {
  const root = project(t, { workers: { glm: { tool: "kilo", model: "zai/glm" }, shared: { tool: "claude", model: "sonnet" } } });
  const worktree = path.join(path.dirname(root), "tree");
  git(root, "worktree", "add", "-q", "--detach", worktree);
  write(root, ".rickshaw/local.json", JSON.stringify({ workers: { glm: { tool: "agy", model: "Gemini 4 Hydrogen" } } }));
  const { workers } = loadConfig(worktree, root);
  assert.deepEqual([workers.glm.tool, workers.shared.tool], ["agy", "claude"]);
  write(root, ".rickshaw/local.json", JSON.stringify({ verify: "true" }));
  assert.throws(() => loadConfig(worktree, root), /only "workers", not "verify"/);
  // A mistake is looked for in the file that has it.
  write(root, ".rickshaw/local.json", JSON.stringify({ workers: { mine: { tool: "nope" } } }));
  assert.throws(() => loadConfig(worktree, root), (error) => error.message.startsWith(`${path.join(root, ".rickshaw/local.json")} needs fixing:`) && !error.message.includes("project.json") && /workers\.mine\.tool/.test(error.message));
});

test("missing and unreadable settings say what to do", (t) => {
  const root = project(t);
  fs.writeFileSync(path.join(root, ".rickshaw/project.json"), "{");
  assert.throws(() => loadConfig(root), /not valid JSON/);
  fs.rmSync(path.join(root, ".rickshaw"), { recursive: true });
  assert.throws(() => loadConfig(root), /rickshaw install/);
});

test("the command line answers help and version, and refuses unknown commands", (t) => {
  const root = project(t);
  assert.equal(rickshaw(root, "--version").out, `${JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version}\n`);
  assert.equal(rickshaw(root).code, 0);
  const unknown = rickshaw(root, "toString");
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /no command "toString"/);
});
