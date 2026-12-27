// What people get when they install Rickshaw: the packed files, and a command that works with only those.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { project, remove } from "./helpers.mjs";

const SOURCE = fileURLToPath(new URL("..", import.meta.url));
const DOCS = ["docs/guide.md", "docs/joining.md", "docs/setup.md"];

/** npm is a .cmd file on Windows, which only a shell can start. Every argument here is safe in one. */
function npm(cwd, ...args) {
  const result = spawnSync("npm", args.map((arg) => `"${arg}"`), { cwd, encoding: "utf8", shell: true, windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

/** Every file below a folder of the source, with forward slashes. */
const filesIn = (dir) => fs.readdirSync(path.join(SOURCE, dir), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => path.relative(SOURCE, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/"));

let base;
let packed;
let installed;
before(() => {
  base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rickshaw-package-")));
  [packed] = JSON.parse(npm(SOURCE, "pack", "--json", "--pack-destination", base));
  npm(base, "install", "--prefix", base, "--no-audit", "--no-fund", "--offline", path.join(base, packed.filename));
  installed = path.join(base, "node_modules", "rickshaw");
});
after(() => remove(base));

test("the package holds what the command needs and what a user reads, and nothing else", () => {
  const wanted = [...["bin", "lib", "skills", "optional-skills", "standard"].flatMap(filesIn), ...DOCS, "README.md", "package.json"];
  assert.deepEqual(packed.files.map((file) => file.path).sort(), wanted.sort());
});

test("no document in the package links to a file that is not in it", () => {
  for (const file of ["README.md", ...DOCS]) {
    // Examples in code blocks are links in the reader's own project.
    const text = fs.readFileSync(path.join(installed, file), "utf8").replace(/^ *```[\s\S]*?^ *```/gm, "");
    for (const [, link] of text.matchAll(/\]\((?!https?:|#)([^)#]+)[^)]*\)/g)) {
      assert.ok(fs.existsSync(path.join(installed, path.dirname(file), link)), `${file} links to ${link}`);
    }
  }
});

test("nothing in the package names the organization of the source", () => {
  const { owner } = JSON.parse(fs.readFileSync(path.join(SOURCE, ".rickshaw/project.json"), "utf8")).tracker;
  for (const { path: file } of packed.files) assert.ok(!fs.readFileSync(path.join(installed, file), "utf8").toLowerCase().includes(owner.toLowerCase()), file);
});

test("the command works from the package alone", (t) => {
  const root = project(t);
  // Without a sign-in, so that nothing asks the real GitHub in the developer's name.
  const env = { ...process.env, GH_CONFIG_DIR: path.join(base, "no-sign-in") };
  for (const name of ["GH_TOKEN", "GITHUB_TOKEN"]) delete env[name];
  const command = (...args) => spawnSync(process.execPath, [path.join(installed, "bin/rickshaw.mjs"), ...args], { cwd: root, encoding: "utf8", env });
  assert.match(command("help").stdout, /^rickshaw <command>/);
  const install = command("install");
  assert.equal(install.status, 0, install.stderr);
  assert.ok(fs.existsSync(path.join(root, ".agents/skills/rickshaw-lead/SKILL.md")));
  // Nobody is signed in, so doctor finds a problem, but it must run to its end.
  const doctor = command("doctor");
  assert.match(doctor.stdout, /the project's skills are from[\s\S]*\d+ problem/, doctor.stderr);
});
