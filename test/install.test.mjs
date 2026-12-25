import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { isOlder } from "../lib/version.mjs";
import { project, rickshaw, write } from "./helpers.mjs";

const LEAD = ".agents/skills/rickshaw-lead/SKILL.md";
const STANDARD = ".rickshaw/documentation.md";

test("install adds the skills, a Claude Code wrapper for each, and leaves settings alone", (t) => {
  const root = project(t);
  const settings = fs.readFileSync(path.join(root, ".rickshaw/project.json"), "utf8");
  const result = rickshaw(root, "install");
  assert.equal(result.code, 0, result.err);
  assert.equal(fs.readFileSync(path.join(root, ".rickshaw/.gitignore"), "utf8"), "local.json\n");
  for (const name of ["rickshaw-intake", "rickshaw-lead", "rickshaw-pr", "rickshaw-release", "rickshaw-review", "rickshaw-worker"]) {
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

const read = (root, file) => fs.readFileSync(path.join(root, file), "utf8");

test("install adds the documentation standard, and says how to use it until AGENTS.md names it", (t) => {
  const root = project(t);
  const first = rickshaw(root, "install");
  assert.equal(first.code, 0, first.err);
  assert.match(read(root, STANDARD), /^# Documentation standard\n[\s\S]*<!-- Installed by rickshaw \d+\.\d+\.\d+\./);
  assert.match(first.out, /add this to AGENTS\.md[\s\S]*## Documents[\s\S]*\(\.rickshaw\/documentation\.md\)/);
  assert.equal(fs.existsSync(path.join(root, "AGENTS.md")), false);

  write(root, "AGENTS.md", "# Rules\n\nSee [the standard](.rickshaw/documentation.md).\n");
  const again = rickshaw(root, "install");
  assert.equal(again.code, 0, again.err);
  assert.doesNotMatch(again.out, /add this to AGENTS\.md/);
  assert.equal(read(root, "AGENTS.md"), "# Rules\n\nSee [the standard](.rickshaw/documentation.md).\n");
});

test("an upgrade replaces the standard of an older version", (t) => {
  const root = project(t);
  rickshaw(root, "install");
  const current = read(root, STANDARD);
  const text = "# Documentation standard\n\nAn older text.\n";
  const digest = createHash("sha256").update(text).digest("hex").slice(0, 12);
  write(root, STANDARD, `${text}\n<!-- Installed by rickshaw 0.1.0. Do not edit: changes are lost on upgrade. ${digest} -->\n`);
  assert.equal(rickshaw(root, "install").code, 0);
  assert.equal(read(root, STANDARD), current);
});

test("a standard that was edited, or that the project wrote itself, stops the install before it changes anything", (t) => {
  for (const isEdited of [true, false]) {
    const root = project(t);
    if (isEdited) rickshaw(root, "install");
    const mine = isEdited ? read(root, STANDARD).replace("## Rules", "## Our rules") : "# Our documents\n";
    write(root, STANDARD, mine);
    if (isEdited) fs.rmSync(path.join(root, LEAD));
    const refused = rickshaw(root, "install");
    assert.equal(refused.code, 1);
    assert.match(refused.err, /\.rickshaw\/documentation\.md[\s\S]*--force/);
    assert.equal(read(root, STANDARD), mine);
    assert.equal(fs.existsSync(path.join(root, LEAD)), false);
    assert.equal(rickshaw(root, "install", "--force").code, 0);
    assert.match(read(root, STANDARD), /^# Documentation standard\n/);
  }
});

test("a project's own standard and documents stay as they are", (t) => {
  const root = project(t);
  const own = { "docs/documentation.md": "# Our standard\n", "docs/documentation-standard.md": "# Older\n", "docs/decisions.md": "# Decisions\n", "AGENTS.md": "# Rules\n\nDocuments follow docs/documentation.md.\n", "CLAUDE.md": "@AGENTS.md\n" };
  for (const [file, text] of Object.entries(own)) write(root, file, text);
  assert.equal(rickshaw(root, "install").code, 0);
  for (const [file, text] of Object.entries(own)) assert.equal(read(root, file), text, file);
  assert.deepEqual(fs.readdirSync(path.join(root, "docs")).sort(), ["decisions.md", "documentation-standard.md", "documentation.md"]);
});

test("what is in the way of a file stops the install before it changes anything, even with --force", (t) => {
  const cases = {
    "a folder": (root) => fs.mkdirSync(path.join(root, STANDARD)),
    "settings that are a folder": (root) => {
      fs.rmSync(path.join(root, ".rickshaw/project.json"));
      fs.mkdirSync(path.join(root, ".rickshaw/project.json"));
    },
    "a file instead of a folder": (root) => write(root, ".agents", "mine"),
  };
  // Windows allows links only to some people, and has no such permissions for folders.
  if (process.platform !== "win32") {
    cases["a link"] = (root) => {
      write(root, "docs/mine.md", "mine");
      fs.symlinkSync("../docs/mine.md", path.join(root, STANDARD));
    };
    cases["one folder for both kinds of skills"] = (root) => {
      write(root, ".agents/skills/own/SKILL.md", "mine");
      fs.mkdirSync(path.join(root, ".claude"));
      fs.symlinkSync("../.agents/skills", path.join(root, ".claude/skills"));
    };
    cases["one skill for both"] = (root) => {
      write(root, ".agents/skills/rickshaw-lead/notes.md", "mine");
      fs.mkdirSync(path.join(root, ".claude/skills"), { recursive: true });
      fs.symlinkSync("../../.agents/skills/rickshaw-lead", path.join(root, ".claude/skills/rickshaw-lead"));
    };
    cases["one folder, before there are skills"] = (root) => {
      fs.mkdirSync(path.join(root, ".agents"));
      fs.symlinkSync(".agents", path.join(root, ".claude"));
    };
    if (process.getuid() !== 0) cases["a folder without permission"] = (root) => fs.chmodSync(path.join(root, ".rickshaw"), 0o500);
  }
  for (const [name, prepare] of Object.entries(cases)) {
    const root = project(t);
    prepare(root);
    const result = rickshaw(root, "install", "--force");
    fs.chmodSync(path.join(root, ".rickshaw"), 0o700);
    assert.equal(result.code, 1, name);
    assert.match(result.err, /Nothing was installed[\s\S]*run `rickshaw install` again/, name);
    for (const file of [LEAD, ".claude/skills/rickshaw-lead/SKILL.md"]) assert.throws(() => read(root, file), /ENOENT|ENOTDIR/, name);
    if (name === "a link") assert.equal(read(root, "docs/mine.md"), "mine");
  }
});

test("the advice about the standard also comes while the settings are still to be filled in", (t) => {
  const root = project(t);
  fs.rmSync(path.join(root, ".rickshaw"), { recursive: true });
  fs.mkdirSync(path.join(root, "AGENTS.md"));
  assert.match(rickshaw(root, "install").out, /add this to AGENTS\.md/);
  const again = rickshaw(root, "install");
  assert.match(again.out, /add this to AGENTS\.md/);
  assert.match(again.err, /needs fixing/);
});

test("a failure part-way leaves whole files only, names what was written, and the next install completes it", { skip: process.platform === "win32" }, (t) => {
  const root = project(t);
  rickshaw(root, "install");
  const lead = read(root, LEAD);
  // A folder where the draft of one file goes makes exactly that file fail.
  const draft = path.join(root, `${LEAD}.rickshaw-new`);
  fs.mkdirSync(draft);
  const failed = rickshaw(root, "install");
  assert.equal(failed.code, 1);
  assert.match(failed.err, /stopped part-way[\s\S]*\d+ of 15 files were written:\n- \.agents[\s\S]*The others are as they were/);
  assert.equal(read(root, LEAD), lead);
  assert.match(rickshaw(root, "install", "--force").err, /run `rickshaw install --force` again/);
  fs.rmSync(draft, { recursive: true });
  assert.equal(rickshaw(root, "install").code, 0);
});
