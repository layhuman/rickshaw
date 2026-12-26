// `rickshaw install`: puts the skills into a project, where agent tools look for them, and the documentation standard.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { CONFIG_FILE, OPTIONAL_SKILLS, PERSONAL_FILE, chosenSkills, loadConfig, optionalSkills } from "./config.mjs";
import { Git } from "./git.mjs";
import { CliError } from "./run.mjs";
import { UPDATE, isOlder, projectVersion, readStamp, stampOf } from "./version.mjs";

const SKILLS = new URL("../skills/", import.meta.url);
const STANDARD = new URL("../standard/documentation.md", import.meta.url);
/** Beside the settings, where it cannot meet a standard that the project wrote itself. */
const STANDARD_FILE = ".rickshaw/documentation.md";

const TEMPLATE = {
  verify: "<command that checks everything that differs from {base}>",
  install: "<command that installs dependencies, or delete this line>",
  mainBranch: "main",
  tracker: { type: "github-projects", owner: "<board owner>", repo: "<owner/name>", project: 0, columns: {} },
};

export function install(args, version) {
  const { values } = parseArgs({ args, options: { force: { type: "boolean" } } });
  const root = Git.open(process.cwd()).cwd;
  // Without settings, nobody can tell which optional skills the project wants. Then they stay as they are, and the new settings name them.
  const chosen = isFile(path.join(root, CONFIG_FILE)) ? chosenSkills(root) : null;
  const files = [];
  const add = (name, source) => {
    const skill = fs.readFileSync(new URL(`${name}/SKILL.md`, source), "utf8").replace(/\r\n/g, "\n");
    const [own, wrapper] = placesOf(name);
    files.push([own, skill], [wrapper, claudeWrapper(name, skill)]);
  };
  for (const name of fs.readdirSync(SKILLS).sort()) add(name, SKILLS);
  for (const name of chosen ?? []) add(`rickshaw-${name}`, OPTIONAL_SKILLS);
  const found = optionalSkills().filter((name) => placesOf(`rickshaw-${name}`).some((file) => isThere(path.join(root, file))));
  const unwanted = chosen === null ? [] : optionalSkills().filter((name) => !chosen.includes(name)).flatMap((name) => placesOf(`rickshaw-${name}`));
  // What lies behind a link may be used by another project, so it is not ours to delete.
  const unlinked = unwanted.filter((file) => !isLinked(root, file));
  const linked = unwanted.filter((file) => !unlinked.includes(file) && isThere(path.join(root, file)));
  const leaving = unlinked.filter((file) => isThere(path.join(root, file)));

  files.push([STANDARD_FILE, fs.readFileSync(STANDARD, "utf8").replace(/\r\n/g, "\n")]);

  const ignoreFile = path.posix.join(path.posix.dirname(CONFIG_FILE), ".gitignore");
  // These two are only created, and are never changed afterwards.
  const created = [[ignoreFile, `${path.basename(PERSONAL_FILE)}\n`], [CONFIG_FILE, `${JSON.stringify(found.length > 0 ? { ...TEMPLATE, skills: found } : TEMPLATE, null, 2)}\n`]].filter(([file]) => !isFile(path.join(root, file)));

  const blocked = [...files.map(([file]) => file), ...created.map(([file]) => file), ...leaving].flatMap((file) => obstacle(root, file) ?? []);
  if (blocked.length === 0) {
    const places = files.map(([file]) => realPlace(path.join(root, file)));
    const same = files.filter((_, i) => places.indexOf(places[i]) !== i).map(([file]) => path.posix.dirname(file));
    blocked.push(...same.map((folder) => `${folder} (through a link, the same folder as the one in .agents/skills, but Claude Code needs files of its own there)`));
  }
  if (blocked.length > 0) throw new CliError(`Nothing was installed, because these are in the way:\n- ${[...new Set(blocked)].join("\n- ")}\nMove them or correct their permissions, and run \`rickshaw install\` again.`);
  const theirs = projectVersion(root);
  if (theirs && isOlder(version, theirs) && !values.force) {
    throw new CliError(`This project's skills are from rickshaw ${theirs}, and yours is ${version}. Installing would take them back. Update yours first: ${UPDATE}`);
  }
  const edited = files.map(([file]) => file).filter((file) => isEdited(path.join(root, file)));
  const editedLeaving = leaving.filter((file) => isEdited(path.join(root, file)));
  if (edited.length + editedLeaving.length > 0 && !values.force) {
    const lists = [];
    if (edited.length > 0) lists.push(`These files were changed by hand, or did not come from Rickshaw:\n- ${edited.join("\n- ")}`);
    if (editedLeaving.length > 0) lists.push(`These would be deleted, because "skills" in ${CONFIG_FILE} does not name them, but they were changed by hand, or did not come from Rickshaw:\n- ${editedLeaving.join("\n- ")}`);
    const effect = [edited.length > 0 && "overwrite", editedLeaving.length > 0 && "delete"].filter(Boolean).join(" the first and ");
    throw new CliError(`${lists.join("\n")}\nNothing was changed. Move what you want to keep into the project's own rules or another file, or use --force to ${effect} ${lists.length > 1 ? "the second" : "them"}.`);
  }
  const all = [...files.map(([file, text]) => [file, stamp(text, version)]), ...created];
  const written = [];
  const removed = [];
  try {
    for (const [file, text] of all) {
      put(path.join(root, file), text);
      written.push(file);
    }
    for (const file of leaving) {
      fs.rmSync(path.join(root, file));
      removed.push(file);
    }
  } catch (error) {
    throw new CliError(`The installation stopped part-way: ${error.message}\n${written.length} of ${all.length} files were written${written.length > 0 ? `:\n- ${written.join("\n- ")}` : "."}${leaving.length > 0 ? `\n${removed.length} of ${leaving.length} files of optional skills that are no longer named were deleted${removed.length > 0 ? `:\n- ${removed.join("\n- ")}` : "."}` : ""}\nThe others are as they were. Solve that and run \`rickshaw install${values.force ? " --force" : ""}\` again. It writes all of them${leaving.length > 0 ? ", and deletes the rest" : ""}.`);
  }
  const isNew = created.some(([file]) => file === CONFIG_FILE);
  process.stdout.write(`Installed rickshaw ${version}:\n${[...files.map(([file]) => file), ...(isNew ? [CONFIG_FILE] : [])].map((file) => `  ${file}`).join("\n")}\n`);
  // Also those whose file is gone already, because an earlier run may have stopped between the two.
  const kept = unlinked.filter((file) => !removeIfEmpty(path.join(root, path.posix.dirname(file))) && removed.includes(file)).map((file) => path.posix.dirname(file));
  if (removed.length > 0) {
    process.stdout.write(`\nDeleted, because "skills" in ${CONFIG_FILE} does not name them:\n${removed.map((file) => `  ${file}`).join("\n")}\n`);
    if (kept.length > 0) process.stdout.write(`These folders stay, because they are not empty or are in use:\n${kept.map((folder) => `  ${folder}`).join("\n")}\n`);
  }
  if (linked.length > 0) process.stdout.write(`\n"skills" in ${CONFIG_FILE} does not name these, but they stay, because they are reached through a link and another project may use them:\n${linked.map((file) => `  ${file}`).join("\n")}\nIf nothing else uses these files, delete them yourself.\n`);
  if (isNew && found.length > 0) process.stdout.write(`\nThe new settings name the optional skills that were here already: ${found.join(", ")}.\n`);
  if (isNew) process.stdout.write(`\nFill in ${CONFIG_FILE}, commit these files on a small branch, and merge it into the main branch. To write the project's rules and skills, ask your agent to use the rickshaw-setup skill.\n`);
  explainStandard(root);
  if (!isNew) loadConfig(root);
}

/** Where a skill is installed: the skill itself, and its wrapper for Claude Code. */
const placesOf = (name) => [`.agents/skills/${name}/SKILL.md`, `.claude/skills/${name}/SKILL.md`];

/** Whether anything has this path, a broken link included. What cannot be looked at counts, so that `obstacle` reports it. */
function isThere(file) {
  try {
    return fs.lstatSync(file, { throwIfNoEntry: false }) !== undefined;
  } catch (error) {
    return error.code !== "ENOTDIR";
  }
}

/** Whether a file is a link, or any folder on the way to it from the project's folder is one. What cannot be looked at does not count: `obstacle` reports it. */
function isLinked(root, file) {
  let at = root;
  for (const name of file.split("/")) {
    at = path.join(at, name);
    let found;
    try {
      found = fs.lstatSync(at, { throwIfNoEntry: false });
    } catch (error) {
      if (["ENOTDIR", "EACCES", "EPERM"].includes(error.code)) return false;
      throw error;
    }
    if (!found) return false;
    if (found.isSymbolicLink()) return true;
  }
  return false;
}

/** Removes a folder that has nothing in it, and says whether it did. */
function removeIfEmpty(folder) {
  try {
    fs.rmdirSync(folder);
    return true;
  } catch {
    return false;
  }
}

function isFile(file) {
  try {
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile() === true;
  } catch (error) {
    // Something above it is not a folder, or may not be entered. `obstacle` says which.
    if (["ENOTDIR", "EACCES", "EPERM"].includes(error.code)) return false;
    throw error;
  }
}

/** Where a file is or will be, after every link on the way to it. */
function realPlace(file) {
  return fs.existsSync(file) ? fs.realpathSync(file) : path.join(realPlace(path.dirname(file)), path.basename(file));
}

/** Writes a whole file or nothing, because half a file would look as if someone had edited it. */
function put(target, text) {
  const draft = `${target}.rickshaw-new`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    fs.writeFileSync(draft, text);
    fs.renameSync(draft, target);
  } catch (error) {
    if (isFile(draft)) fs.rmSync(draft);
    throw error;
  }
}

/** What makes it impossible to write a file, or null. Even --force does not replace a folder, or write through a link to another file. */
function obstacle(root, file) {
  const target = path.join(root, file);
  let last = root;
  try {
    // From the project's folder downwards, because nothing can be asked about a path below something that is not a folder.
    for (const name of path.posix.dirname(file).split("/")) {
      const next = path.join(last, name);
      if (!fs.lstatSync(next, { throwIfNoEntry: false })) break;
      last = next;
      if (!fs.statSync(last, { throwIfNoEntry: false })?.isDirectory()) return `${shown(root, last)} (not a folder)`;
    }
    const folder = last;
    fs.accessSync(folder, fs.constants.W_OK | fs.constants.X_OK);
    const found = folder === path.dirname(target) && fs.lstatSync(target, { throwIfNoEntry: false });
    if (!found) return null;
    if (!found.isFile()) return `${file} (${found.isSymbolicLink() ? "a link" : "not a file"})`;
    last = target;
    fs.accessSync(target, fs.constants.R_OK | fs.constants.W_OK);
    return null;
  } catch (error) {
    if (!["EACCES", "EPERM", "EROFS"].includes(error.code)) throw error;
    return `${shown(root, last)} (you may not read or change it)`;
  }
}

const shown = (root, file) => path.relative(root, file).split(path.sep).join("/") || "the project's folder";

/** Says how to use the standard, unless the project's rules name it already. Rickshaw never writes to them. */
function explainStandard(root) {
  const rules = path.join(root, "AGENTS.md");
  if (isFile(rules) && fs.readFileSync(rules, "utf8").includes(STANDARD_FILE)) return;
  process.stdout.write(`\nTo use the documentation standard, add this to AGENTS.md, with the project's own documents and exceptions below it:\n\n## Documents\n\nThis project follows the [documentation standard](${STANDARD_FILE}).\n`);
}

/** Claude Code looks in .claude/skills; the skill itself has one home. */
function claudeWrapper(name, skill) {
  const header = /^---\n[\s\S]*?\n---\n/.exec(skill)[0];
  return `${header}\nRead \`.agents/skills/${name}/SKILL.md\` and follow it exactly.\n`;
}

const digest = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);

function stamp(text, version) {
  return `${text}${stampOf(version, digest(text))}`;
}

function isEdited(file) {
  if (!fs.existsSync(file)) return false;
  const installed = readStamp(fs.readFileSync(file, "utf8"));
  return !installed || digest(installed.text) !== installed.digest;
}
