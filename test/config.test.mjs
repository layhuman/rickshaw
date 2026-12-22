import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { checkConfig, loadConfig, worktreesDir } from "../lib/config.mjs";
import { SETTINGS, project, rickshaw } from "./helpers.mjs";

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

test("missing and unreadable settings say what to do", (t) => {
  const root = project(t);
  fs.writeFileSync(path.join(root, ".rickshaw/project.json"), "{");
  assert.throws(() => loadConfig(root), /not valid JSON/);
  fs.rmSync(path.join(root, ".rickshaw"), { recursive: true });
  assert.throws(() => loadConfig(root), /rickshaw install/);
});

test("the command line answers help and version, and refuses unknown commands", (t) => {
  const root = project(t);
  assert.equal(rickshaw(root, "--version").out, "0.1.0\n");
  assert.equal(rickshaw(root).code, 0);
  const unknown = rickshaw(root, "toString");
  assert.equal(unknown.code, 1);
  assert.match(unknown.err, /no command "toString"/);
});
