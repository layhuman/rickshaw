import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { project, rickshaw, write } from "./helpers.mjs";

const LEAD = ".agents/skills/rickshaw-lead/SKILL.md";

test("install adds the skills, a Claude Code wrapper for each, and leaves settings alone", (t) => {
  const root = project(t);
  const settings = fs.readFileSync(path.join(root, ".rickshaw/project.json"), "utf8");
  const result = rickshaw(root, "install");
  assert.equal(result.code, 0, result.err);
  assert.equal(fs.readFileSync(path.join(root, ".rickshaw/.gitignore"), "utf8"), "local.json\n");
  for (const name of ["rickshaw-lead", "rickshaw-worker"]) {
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
