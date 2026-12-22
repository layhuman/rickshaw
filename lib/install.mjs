// `rickshaw install`: puts the skills into a project, where agent tools look for them.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { CONFIG_FILE, PERSONAL_FILE, loadConfig } from "./config.mjs";
import { Git } from "./git.mjs";
import { CliError } from "./run.mjs";
import { UPDATE, isOlder, projectVersion, readStamp, stampOf } from "./version.mjs";

const SKILLS = new URL("../skills/", import.meta.url);

const TEMPLATE = {
  verify: "<command that checks everything that differs from {base}>",
  install: "<command that installs dependencies, or delete this line>",
  mainBranch: "main",
  tracker: { type: "github-projects", owner: "<board owner>", repo: "<owner/name>", project: 0, columns: {} },
};

export function install(args, version) {
  const { values } = parseArgs({ args, options: { force: { type: "boolean" } } });
  const root = Git.open(process.cwd()).cwd;
  const theirs = projectVersion(root);
  if (theirs && isOlder(version, theirs) && !values.force) {
    throw new CliError(`This project's skills are from rickshaw ${theirs}, and yours is ${version}. Installing would take them back. Update yours first: ${UPDATE}`);
  }

  const files = [];
  for (const name of fs.readdirSync(SKILLS).sort()) {
    const skill = fs.readFileSync(new URL(`${name}/SKILL.md`, SKILLS), "utf8").replace(/\r\n/g, "\n");
    files.push([`.agents/skills/${name}/SKILL.md`, skill]);
    files.push([`.claude/skills/${name}/SKILL.md`, claudeWrapper(name, skill)]);
  }

  const edited = files.map(([file]) => file).filter((file) => isEdited(path.join(root, file)));
  if (edited.length > 0 && !values.force) {
    throw new CliError(`These files were changed by hand:\n- ${edited.join("\n- ")}\nMove the changes into the project's own rules, or use --force to overwrite them.`);
  }
  for (const [file, text] of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), stamp(text, version));
  }
  process.stdout.write(`Installed rickshaw ${version}:\n${files.map(([file]) => `  ${file}`).join("\n")}\n`);

  const settings = path.join(root, CONFIG_FILE);
  const ignore = path.join(path.dirname(settings), ".gitignore");
  if (!fs.existsSync(ignore)) {
    fs.mkdirSync(path.dirname(ignore), { recursive: true });
    fs.writeFileSync(ignore, `${path.basename(PERSONAL_FILE)}\n`);
  }
  if (fs.existsSync(settings)) {
    loadConfig(root);
    return;
  }
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, `${JSON.stringify(TEMPLATE, null, 2)}\n`);
  process.stdout.write(`  ${CONFIG_FILE}\n\nFill in ${CONFIG_FILE}, then commit these files on the main branch.\n`);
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
