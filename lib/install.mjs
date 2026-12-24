// `rickshaw install`: puts the skills into a project, where agent tools look for them, and the documentation standard.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { CONFIG_FILE, PERSONAL_FILE, loadConfig } from "./config.mjs";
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

  files.push([STANDARD_FILE, fs.readFileSync(STANDARD, "utf8").replace(/\r\n/g, "\n")]);

  const edited = files.map(([file]) => file).filter((file) => isEdited(path.join(root, file)));
  if (edited.length > 0 && !values.force) {
    throw new CliError(`These files were changed by hand, or did not come from Rickshaw:\n- ${edited.join("\n- ")}\nMove what you want to keep into the project's own rules or another file, or use --force to overwrite them.`);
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
    explainStandard(root);
    loadConfig(root);
    return;
  }
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  fs.writeFileSync(settings, `${JSON.stringify(TEMPLATE, null, 2)}\n`);
  process.stdout.write(`  ${CONFIG_FILE}\n\nFill in ${CONFIG_FILE}, then commit these files on the main branch.\n`);
  explainStandard(root);
}

/** Says how to use the standard, unless the project's rules name it already. Rickshaw never writes to them. */
function explainStandard(root) {
  const rules = path.join(root, "AGENTS.md");
  if (fs.existsSync(rules) && fs.readFileSync(rules, "utf8").includes(STANDARD_FILE)) return;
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
