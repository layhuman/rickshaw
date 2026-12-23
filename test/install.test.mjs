import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { isOlder } from "../lib/version.mjs";
import { project, rickshaw, write } from "./helpers.mjs";

const LEAD = ".agents/skills/rickshaw-lead/SKILL.md";

test("install adds the skills, a Claude Code wrapper for each, and leaves settings alone", (t) => {
  const root = project(t);
  const settings = fs.readFileSync(path.join(root, ".rickshaw/project.json"), "utf8");
  const result = rickshaw(root, "install");
  assert.equal(result.code, 0, result.err);
  assert.equal(fs.readFileSync(path.join(root, ".rickshaw/.gitignore"), "utf8"), "local.json\n");
  for (const name of ["rickshaw-intake", "rickshaw-lead", "rickshaw-pr", "rickshaw-release", "rickshaw-worker"]) {
    assert.match(fs.readFileSync(path.join(root, `.agents/skills/${name}/SKILL.md`), "utf8"), new RegExp(`^---\nname: ${name}\n`));
    assert.match(fs.readFileSync(path.join(root, `.claude/skills/${name}/SKILL.md`), "utf8"), new RegExp(`^---\nname: ${name}\n[\\s\\S]*\\.agents/skills/${name}/SKILL\\.md`));
  }
  assert.equal(fs.readFileSync(path.join(root, ".rickshaw/project.json"), "utf8"), settings);
});

test("installing again is fine, even with Windows line endings, but hand edits are kept", (t) => {
  const root = project(t);
  rickshaw(root, "install");
  const installed = fs.readFileSync(path.join(root, LEAD), "utf8");
  write(root, LEAD, installed.replace(/\n/g, "\r\n"));
  assert.equal(rickshaw(root, "install").code, 0);
  write(root, LEAD, installed.replace("# Lead an item", "# My way"));
  const refused = rickshaw(root, "install");
  assert.equal(refused.code, 1);
  assert.match(refused.err, /rickshaw-lead/);
  assert.match(fs.readFileSync(path.join(root, LEAD), "utf8"), /# My way/);
  assert.equal(rickshaw(root, "install", "--force").code, 0);
  assert.equal(fs.readFileSync(path.join(root, LEAD), "utf8"), installed);
});

test("a new project gets settings to fill in, which are not accepted until they are", (t) => {
  const root = project(t);
  fs.rmSync(path.join(root, ".rickshaw"), { recursive: true });
  assert.equal(rickshaw(root, "install").code, 0);
  const result = rickshaw(root, "items");
  assert.equal(result.code, 1);
  assert.match(result.err, /needs fixing[\s\S]*"verify"[\s\S]*"install"[\s\S]*tracker\.owner/);
});

test("a command older than the project's skills says so, and does not take the skills back", (t) => {
  const root = project(t);
  rickshaw(root, "install");
  const same = rickshaw(root, "status", "24");
  assert.doesNotMatch(same.err, /this project uses version/);

  const newer = fs.readFileSync(path.join(root, LEAD), "utf8").replace(/Installed by rickshaw \S+\. Do/, "Installed by rickshaw 9.10.0. Do");
  write(root, LEAD, newer);
  assert.match(rickshaw(root, "status", "24").err, /uses version 9\.10\.0, and yours is \d+\.\d+\.\d+\. Update it: npm install/);
  const refused = rickshaw(root, "install");
  assert.equal(refused.code, 1);
  assert.match(refused.err, /take them back/);
  assert.equal(fs.readFileSync(path.join(root, LEAD), "utf8"), newer);
  assert.equal(rickshaw(root, "install", "--force").code, 0);
});

test("versions are compared as numbers", () => {
  for (const [a, b, older] of [["0.2.0", "0.3.0", true], ["0.9.0", "0.10.0", true], ["1.0.0", "0.9.9", false], ["0.3.0", "0.3.0", false], ["0.3.0", "0.3.1", true]]) assert.equal(isOlder(a, b), older, `${a} ${b}`);
});
