import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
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
  for (const name of ["rickshaw-edit", "rickshaw-intake", "rickshaw-lead", "rickshaw-pr", "rickshaw-release", "rickshaw-review", "rickshaw-setup", "rickshaw-worker"]) {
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

test("only the install that creates the settings mentions rickshaw-setup", (t) => {
  const root = project(t);
  const configured = rickshaw(root, "install");
  assert.equal(configured.code, 0, configured.err);
  assert.doesNotMatch(configured.out, /use the rickshaw-setup skill/);

  fs.rmSync(path.join(root, ".rickshaw"), { recursive: true });
  const first = rickshaw(root, "install");
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /Fill in \.rickshaw\/project\.json[^\n]*use the rickshaw-setup skill\.\n/);
  assert.match(first.out, /commit these files on a small branch, and merge it into the main branch\./);
  assert.doesNotMatch(rickshaw(root, "install").out, /use the rickshaw-setup skill/);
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
  assert.match(failed.err, /stopped part-way[\s\S]*\d+ of 19 files were written:\n- \.agents[\s\S]*The others are as they were/);
  assert.equal(read(root, LEAD), lead);
  assert.match(rickshaw(root, "install", "--force").err, /run `rickshaw install --force` again/);
  fs.rmSync(draft, { recursive: true });
  assert.equal(rickshaw(root, "install").code, 0);
});

const UI = ".agents/skills/rickshaw-ui-check/SKILL.md";
const UI_WRAPPER = ".claude/skills/rickshaw-ui-check/SKILL.md";
const exists = (root, file) => fs.existsSync(path.join(root, file));
const setSkills = (root, skills) => write(root, ".rickshaw/project.json", JSON.stringify({ ...JSON.parse(read(root, ".rickshaw/project.json")), skills }));

/** A project that had the optional skill and no longer names it. */
function deselected(t) {
  const root = project(t, { skills: ["ui-check"] });
  const result = rickshaw(root, "install");
  assert.equal(result.code, 0, result.err);
  assert.ok(exists(root, UI) && exists(root, UI_WRAPPER));
  setSkills(root, []);
  return root;
}

test("an optional skill is installed only if the settings name it, once, and with its wrapper", (t) => {
  const root = project(t);
  assert.equal(rickshaw(root, "install").code, 0);
  assert.equal(exists(root, path.dirname(UI)) || exists(root, path.dirname(UI_WRAPPER)), false);
  setSkills(root, ["ui-check", "ui-check"]);
  const result = rickshaw(root, "install");
  assert.equal(result.code, 0, result.err);
  assert.match(read(root, UI), /^---\nname: rickshaw-ui-check\n[\s\S]*<!-- Installed by rickshaw /);
  assert.match(read(root, UI_WRAPPER), /^---\nname: rickshaw-ui-check\n[\s\S]*Read `\.agents\/skills\/rickshaw-ui-check\/SKILL\.md`/);
});

test("an upgrade replaces an optional skill of an older version, but not one that was edited", (t) => {
  const root = project(t, { skills: ["ui-check"] });
  rickshaw(root, "install");
  const current = read(root, UI);
  const text = "---\nname: rickshaw-ui-check\n---\n\nAn older text.\n";
  const digest = createHash("sha256").update(text).digest("hex").slice(0, 12);
  write(root, UI, `${text}\n<!-- Installed by rickshaw 0.1.0. Do not edit: changes are lost on upgrade. ${digest} -->\n`);
  assert.equal(rickshaw(root, "install").code, 0);
  assert.equal(read(root, UI), current);
  write(root, UI, `mine\n${current}`);
  const refused = rickshaw(root, "install");
  assert.equal(refused.code, 1);
  assert.match(refused.err, /changed by hand[\s\S]*rickshaw-ui-check[\s\S]*--force to overwrite them/);
  assert.equal(read(root, UI), `mine\n${current}`);
});

test("settings that do not say clearly which skills are wanted stop the install before it changes anything", (t) => {
  const root = deselected(t);
  fs.rmSync(path.join(root, LEAD));
  const settings = read(root, ".rickshaw/project.json");
  for (const [text, message] of [[settings.replace('"skills":[]', '"skills":["ui-chek"]'), /"ui-chek"[\s\S]*It has: ui-check\./], [settings.replace('"skills":[]', '"skills":"ui-check"'), /must be a list/], ["{", /not valid JSON/], ["null", /between \{ and \}/], ["[]", /between \{ and \}/], ["5", /between \{ and \}/], [settings.replace('"skills":[]', '"skill":["ui-check"]'), /"skill" is not a known setting/]]) {
    write(root, ".rickshaw/project.json", text);
    for (const force of [[], ["--force"]]) {
      const refused = rickshaw(root, "install", ...force);
      assert.equal(refused.code, 1);
      assert.match(refused.err, message);
      assert.ok(exists(root, UI) && exists(root, UI_WRAPPER) && !exists(root, LEAD));
    }
  }
});

test("without settings, optional skills stay, because nobody can tell whether they are wanted", (t) => {
  const root = deselected(t);
  fs.rmSync(path.join(root, ".rickshaw/project.json"));
  const first = rickshaw(root, "install");
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /already: ui-check\./);
  assert.deepEqual(JSON.parse(read(root, ".rickshaw/project.json")).skills, ["ui-check"]);
  // The next run, with the settings still to be filled in, must not delete them either.
  assert.match(rickshaw(root, "install").err, /needs fixing/);
  assert.ok(exists(root, UI) && exists(root, UI_WRAPPER));
});

test("an unedited optional skill that is no longer named is deleted, even with Windows line endings or half gone", (t) => {
  const root = deselected(t);
  write(root, UI, read(root, UI).replace(/\n/g, "\r\n"));
  write(root, ".agents/skills/own/SKILL.md", "mine");
  const result = rickshaw(root, "install");
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Deleted, because "skills"[\s\S]*\.agents\/skills\/rickshaw-ui-check\/SKILL\.md\n {2}\.claude\/skills\/rickshaw-ui-check\/SKILL\.md\n/);
  assert.equal(exists(root, path.dirname(UI)) || exists(root, path.dirname(UI_WRAPPER)), false);
  assert.ok(exists(root, LEAD));
  assert.equal(read(root, ".agents/skills/own/SKILL.md"), "mine");
  assert.doesNotMatch(rickshaw(root, "install").out, /Deleted/);

  const half = deselected(t);
  fs.rmSync(path.join(half, path.dirname(UI)), { recursive: true });
  assert.equal(rickshaw(half, "install").code, 0);
  assert.equal(exists(half, UI_WRAPPER), false);
});

test("an optional skill that was edited, or is the project's own, is deleted only with --force", (t) => {
  for (const file of [UI, UI_WRAPPER]) {
    for (const change of [(text) => text.replace("---\n\n", "---\n\nOur addition.\n"), () => "# Our own\n"]) {
      const root = deselected(t);
      const mine = change(read(root, file));
      write(root, file, mine);
      fs.rmSync(path.join(root, LEAD));
      const refused = rickshaw(root, "install");
      assert.equal(refused.code, 1);
      assert.match(refused.err, /would be deleted[\s\S]*rickshaw-ui-check[\s\S]*Nothing was changed[\s\S]*--force to delete them/);
      assert.equal(read(root, file), mine);
      assert.ok(exists(root, UI) && exists(root, UI_WRAPPER) && !exists(root, LEAD));
      assert.equal(rickshaw(root, "install", "--force").code, 0);
      assert.equal(exists(root, UI) || exists(root, UI_WRAPPER), false);
    }
  }
  const both = deselected(t);
  write(both, UI, "mine");
  write(both, LEAD, "mine");
  assert.match(rickshaw(both, "install").err, /changed by hand[^:]*:\n- \.agents\/skills\/rickshaw-lead[\s\S]*would be deleted[\s\S]*ui-check[\s\S]*--force to overwrite the first and delete the second/);
});

test("other files beside a deleted optional skill stay, and the output says so", (t) => {
  const root = deselected(t);
  write(root, ".agents/skills/rickshaw-ui-check/notes.md", "mine");
  const result = rickshaw(root, "install", "--force");
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /These folders stay[^\n]*\n {2}\.agents\/skills\/rickshaw-ui-check\n/);
  assert.doesNotMatch(result.out, /stay[\s\S]*\.claude\/skills\/rickshaw-ui-check\n/);
  assert.equal(read(root, ".agents/skills/rickshaw-ui-check/notes.md"), "mine");
  assert.equal(exists(root, UI), false);
});

test("an optional skill behind a link stays, even with --force, and the rest is installed", { skip: process.platform === "win32" }, (t) => {
  for (const linked of [path.dirname(UI), UI]) {
    const root = deselected(t);
    const shared = path.join(path.dirname(root), "shared");
    fs.renameSync(path.join(root, linked), shared);
    fs.symlinkSync(shared, path.join(root, linked));
    fs.rmSync(path.join(root, LEAD));
    const result = rickshaw(root, "install", "--force");
    assert.equal(result.code, 0, result.err);
    assert.match(result.out, /they stay, because they are reached through a link[^\n]*\n {2}\.agents\/skills\/rickshaw-ui-check\/SKILL\.md\n/);
    assert.ok(fs.existsSync(shared) && exists(root, UI) && exists(root, LEAD));
    assert.equal(exists(root, UI_WRAPPER), false);
  }
});

test("something unusual in the place of a deselected skill is never deleted, and what is deleted is always said", (t) => {
  const root = deselected(t);
  const folder = path.dirname(UI_WRAPPER);
  fs.rmSync(path.join(root, folder), { recursive: true });
  write(root, folder, "mine");
  const result = rickshaw(root, "install", "--force");
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /Deleted, because "skills"[^\n]*\n {2}\.agents\/skills\/rickshaw-ui-check\/SKILL\.md\n/);
  assert.equal(read(root, folder), "mine");
  assert.equal(exists(root, path.dirname(UI)), false);

  // Windows allows links only to some people, and has no such permissions for folders.
  if (process.platform === "win32") return;
  const loop = deselected(t);
  fs.rmSync(path.join(loop, folder), { recursive: true });
  fs.symlinkSync("rickshaw-ui-check", path.join(loop, folder));
  const looped = rickshaw(loop, "install");
  assert.equal(looped.code, 0, looped.err);
  assert.ok(fs.lstatSync(path.join(loop, folder)).isSymbolicLink());

  if (process.getuid() === 0) return;
  const closed = deselected(t);
  fs.rmSync(path.join(closed, LEAD));
  fs.chmodSync(path.join(closed, folder), 0);
  const refused = rickshaw(closed, "install", "--force");
  fs.chmodSync(path.join(closed, folder), 0o700);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /Nothing was installed[\s\S]*rickshaw-ui-check \(you may not read or change it\)/);
  assert.ok(exists(closed, UI) && exists(closed, UI_WRAPPER) && !exists(closed, LEAD));
});

test("a failure between the deletions says what was deleted, and the next install completes it", (t) => {
  const root = deselected(t);
  // Makes the second deletion fail, on every system.
  const hook = path.join(path.dirname(root), "hook.mjs");
  fs.writeFileSync(hook, 'import fs from "node:fs";\nconst rm = fs.rmSync;\nfs.rmSync = (file, ...rest) => {\n  if (String(file).includes(".claude")) throw new Error("it is in use");\n  return rm(file, ...rest);\n};\n');
  const failed = spawnSync(process.execPath, ["--import", pathToFileURL(hook).href, fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url)), "install"], { cwd: root, encoding: "utf8" });
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /it is in use\n19 of 19 files were written[\s\S]*1 of 2 files of optional skills[^\n]*deleted:\n- \.agents\/skills\/rickshaw-ui-check\/SKILL\.md\n/);
  assert.ok(!exists(root, UI) && exists(root, UI_WRAPPER));
  assert.equal(rickshaw(root, "install").code, 0);
  assert.equal(exists(root, path.dirname(UI)) || exists(root, path.dirname(UI_WRAPPER)), false);
});

test("a failure before the deletions says that nothing was deleted, and the next install completes it", { skip: process.platform === "win32" }, (t) => {
  const root = deselected(t);
  const draft = path.join(root, `${LEAD}.rickshaw-new`);
  fs.mkdirSync(draft);
  const failed = rickshaw(root, "install");
  assert.equal(failed.code, 1);
  assert.match(failed.err, /\d+ of 19 files were written[\s\S]*0 of 2 files of optional skills that are no longer named were deleted\.[\s\S]*and deletes the rest/);
  assert.ok(exists(root, UI) && exists(root, UI_WRAPPER));
  fs.rmSync(draft, { recursive: true });
  assert.equal(rickshaw(root, "install").code, 0);
  assert.equal(exists(root, UI) || exists(root, UI_WRAPPER), false);
});
