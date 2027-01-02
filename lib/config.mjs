import fs from "node:fs";
import path from "node:path";
import { CliError } from "./run.mjs";
import { UPDATE } from "./version.mjs";

export const CONFIG_FILE = ".rickshaw/project.json";
/** Each person's own workers. Kept out of git, so it exists only in the main checkout. */
export const PERSONAL_FILE = ".rickshaw/local.json";
export const STATUSES = ["Decide", "Todo", "Doing", "In Review", "Merged", "Staged", "Live", "Dropped"];

/** What to do when the tracker has no column or state for a status. */
export function missingColumnAdvice(status) {
  const settings = `Set "tracker.columns" in ${CONFIG_FILE}.`;
  if (status !== "Staged") return settings;
  return `${settings} A project without a test environment does not need Staged: its items go from Merged straight to Live, with \`rickshaw release Live <commit>\`.`;
}

/** For `rickshaw doctor`: the statuses that have no column or state. `names` are those that exist. */
export function checkStatuses(names, columns, missing) {
  const found = [];
  for (const status of STATUSES) {
    const name = columns[status] ?? status;
    if (names.includes(name)) continue;
    // Staged is optional, unless the settings name a column for it.
    if (status === "Staged" && !columns.Staged) found.push({ level: "ok", text: "There is no Staged, which is right for a project without a test environment" });
    else found.push({ level: "problem", text: `${missing} "${name}" for ${status}. It has: ${names.join(", ")}.`, fix: `Add it, or set "tracker.columns" in ${CONFIG_FILE}.` });
  }
  if (!found.some(({ level }) => level === "problem")) found.unshift({ level: "ok", text: "Every status that is needed has its place" });
  return found;
}

const DEFAULTS = { mainBranch: "main", itemsDir: "docs/items", maxParts: 3, install: null, skipped: null, worktreesDir: null, workers: {}, skills: [], maintainers: null, releases: null };
/** Who may record a release, once maintainers are listed. The first is the default. */
const RELEASES = ["maintainers", "everyone"];
const WORKER_DEFAULTS = { commands: [], timeout: 60, atOnce: 1 };
/** Tool -> what its model names look like. They reach a command line, so only plain characters pass. */
const MODELS = { kilo: /^[\w.~:-]+(\/[\w.~:-]+)+$/, claude: /^[\w.-]+$/, agy: /^[\w.() -]+$/ };

/** Skills that suit only some projects. One folder for each, named as it is installed. */
export const OPTIONAL_SKILLS = new URL("../optional-skills/", import.meta.url);

/** The names a project can use under "skills": those of the folders, without "rickshaw-". */
export const optionalSkills = () => fs.readdirSync(OPTIONAL_SKILLS).map((folder) => folder.replace(/^rickshaw-/, "")).sort();

/** What is wrong with "skills" in the settings. */
function skillProblems(skills) {
  const known = optionalSkills();
  if (!Array.isArray(skills)) return [`"skills" must be a list such as ["${known[0]}"], or left out`];
  return skills.filter((name) => !known.includes(name)).map((name) => `"skills" names ${JSON.stringify(name)}, which is not an optional skill of this version. It has: ${known.join(", ")}. If a newer version has it, update yours: ${UPDATE}`);
}

const unknownSettings = (settings) => Object.keys(settings).filter((key) => !(key in DEFAULTS) && key !== "verify" && key !== "tracker").map((key) => `"${key}" is not a known setting. If a newer version of Rickshaw has it, update yours: ${UPDATE}`);

/**
 * The optional skills that the project's settings name. For `install`, which also works while the other settings are
 * still to be filled in. An unknown setting is refused: it may be "skills" with a typing error, and `install` deletes
 * the skills that are not named.
 */
export function chosenSkills(root) {
  const settings = readJson(root, CONFIG_FILE);
  const { skills = [] } = settings;
  const problems = [...unknownSettings(settings), ...skillProblems(skills)];
  if (problems.length > 0) throw new CliError(`${CONFIG_FILE} needs fixing:\n- ${problems.join("\n- ")}`);
  return [...new Set(skills)];
}

/** The project's settings, with the person's own workers added to it or replacing workers of the same name. */
export function loadConfig(root, mainCheckout = root) {
  const settings = readJson(root, CONFIG_FILE);
  if (settings === null) throw new CliError(`This project has no ${CONFIG_FILE}. Run \`rickshaw install\` and fill it in.`);
  const personal = readJson(mainCheckout, PERSONAL_FILE) ?? {};
  const extra = Object.keys(personal).filter((key) => key !== "workers");
  if (extra.length > 0) throw new CliError(`${PERSONAL_FILE} may hold only "workers", not "${extra.join('", "')}". Everything else is the same for the whole team.`);
  return checkConfig({ ...settings, workers: { ...settings.workers, ...personal.workers } }, { file: path.join(mainCheckout, PERSONAL_FILE), workers: Object.keys(personal.workers ?? {}) });
}

function readJson(root, file) {
  let raw;
  try {
    raw = fs.readFileSync(path.join(root, file), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    if (["EACCES", "EPERM"].includes(error.code)) throw new CliError(`You may not read ${file}. Correct its permissions.`);
    throw error;
  }
  return parse(raw, file);
}

function parse(raw, file) {
  let settings;
  try {
    settings = JSON.parse(raw);
  } catch (error) {
    throw new CliError(`${file} is not valid JSON: ${error.message}`);
  }
  if (settings === null || typeof settings !== "object" || Array.isArray(settings)) throw new CliError(`${file} must hold settings between { and }.`);
  return settings;
}

/** Only the install command, from the text of the settings as some commit has them. What is wrong with other settings does not matter for it. */
export function installFrom(text) {
  const { install = null } = parse(text, CONFIG_FILE);
  if (install !== null && (typeof install !== "string" || install.trim() === "" || install.startsWith("<"))) throw new CliError(`${CONFIG_FILE} needs fixing:\n- "install" must be a command, or left out`);
  return install;
}

/** @param personal the person's own file and the names of the workers from it */
export function checkConfig(settings, personal = { file: PERSONAL_FILE, workers: [] }) {
  const shared = [];
  const own = [];
  let problems = shared;
  const config = { ...DEFAULTS, ...settings };
  const text = (value) => typeof value === "string" && value.trim() !== "" && !value.startsWith("<");

  problems.push(...unknownSettings(settings));
  if (!text(config.verify)) problems.push('"verify" must be the command that checks a branch');
  if (!text(config.mainBranch)) problems.push('"mainBranch" must be a branch name');
  if (!text(config.itemsDir) || path.isAbsolute(config.itemsDir) || config.itemsDir.split(/[\\/]/).includes("..")) {
    problems.push('"itemsDir" must be a folder inside the project');
  }
  if (config.install !== null && !text(config.install)) problems.push('"install" must be a command, or left out');
  if (config.skipped !== null && !text(config.skipped)) problems.push('"skipped" must be a text that "verify" prints for a check it skipped, such as "SKIPPED", or left out');
  if (config.worktreesDir !== null && !text(config.worktreesDir)) problems.push('"worktreesDir" must be a folder, or left out');
  if (!Number.isInteger(config.maxParts) || config.maxParts < 1) problems.push('"maxParts" must be a whole number above 0');

  problems.push(...skillProblems(config.skills));

  // An empty list would lock everyone out, so it is not taken as "no maintainers".
  if (config.maintainers !== null && !(Array.isArray(config.maintainers) && config.maintainers.length > 0 && config.maintainers.every((login) => text(login) && /^[^\s@]\S*$/.test(login)))) {
    problems.push('"maintainers" must be a list with at least one login in the tracker, such as ["ann"], or left out');
  }
  if (config.releases !== null && !RELEASES.includes(config.releases)) problems.push(`"releases" must be "${RELEASES.join('" or "')}", or left out`);
  else if (config.releases === "maintainers" && config.maintainers === null) problems.push('"releases" is "maintainers", but "maintainers" does not say who they are');

  config.workers = Object.fromEntries(Object.entries(config.workers ?? {}).map(([name, worker]) => [name, { ...WORKER_DEFAULTS, ...worker }]));
  for (const [name, worker] of Object.entries(config.workers)) {
    problems = personal.workers.includes(name) ? own : shared;
    const at = `"workers.${name}`;
    if (!/^[\w-]+$/.test(name)) problems.push(`${at}" may use only letters, digits, - and _ in its name`);
    for (const key of Object.keys(worker)) if (!["tool", "model", ...Object.keys(WORKER_DEFAULTS)].includes(key)) problems.push(`${at}.${key}" is not a known setting`);
    if (!Object.hasOwn(MODELS, worker.tool ?? "")) problems.push(`${at}.tool" must be one of: ${Object.keys(MODELS).join(", ")}`);
    else if (!MODELS[worker.tool].test(worker.model ?? "")) problems.push(`${at}.model" must be a model name of ${worker.tool}${worker.tool === "kilo" ? ", such as provider/model" : ""}`);
    if (!Array.isArray(worker.commands) || !worker.commands.every((command) => text(command) && !command.slice(0, -1).includes("*"))) {
      problems.push(`${at}.commands" must be a list such as "pnpm *", with a * only at the end`);
    }
    if (!(worker.timeout > 0)) problems.push(`${at}.timeout" must be a number of minutes`);
    if (!Number.isInteger(worker.atOnce) || worker.atOnce < 1) problems.push(`${at}.atOnce" must be a whole number above 0`);
  }

  problems = shared;
  const tracker = config.tracker ?? {};
  if (tracker.columns !== undefined && (tracker.columns === null || typeof tracker.columns !== "object")) problems.push('"tracker.columns" must be a list of names such as { "Live": "Done" }, or left out');
  if (tracker.goalType !== undefined) {
    if (tracker.type !== "youtrack") problems.push('"tracker.goalType" is only for YouTrack. On GitHub, a goal is an issue with the label "goal"');
    else if (!text(tracker.goalType)) problems.push('"tracker.goalType" must be the name of a type in YouTrack, such as "Epic", or left out');
  }
  if (tracker.type === "github-projects") {
    if (!text(tracker.owner)) problems.push('"tracker.owner" must be the GitHub user or organization that owns the board');
    if (!/^[\w.-]+\/[\w.-]+$/.test(tracker.repo ?? "")) problems.push('"tracker.repo" must look like "owner/name"');
    if (!Number.isInteger(tracker.project)) problems.push('"tracker.project" must be the number of the board');
  } else if (tracker.type === "youtrack") {
    if (!isTrusted(tracker.url)) {
      problems.push('"tracker.url" must look like "https://name.youtrack.cloud". For your own server, each person also sets YOUTRACK_URL to the same address, because their token is sent there');
    }
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(tracker.project ?? "")) problems.push('"tracker.project" must be the project\'s key exactly as YouTrack shows it in its IDs, such as "SHOP"');
  } else {
    problems.push('"tracker.type" must be "github-projects" or "youtrack"');
  }
  for (const status of Object.keys(tracker.columns ?? {})) {
    if (!STATUSES.includes(status)) problems.push(`"tracker.columns" names an unknown status "${status}"`);
  }

  const wrong = [[CONFIG_FILE, shared], [personal.file, own]].filter(([, list]) => list.length > 0);
  if (wrong.length > 0) throw new CliError(wrong.map(([file, list]) => `${file} needs fixing:\n- ${list.join("\n- ")}`).join("\n"));
  config.itemsDir = config.itemsDir.replace(/\\/g, "/").replace(/\/+$/, "");
  return config;
}

/** Whether a person's token may go to this address. The settings are shared, so a changed address could collect tokens. */
function isTrusted(url) {
  if (typeof url !== "string") return false;
  return /^https:\/\/[a-z0-9-]+\.youtrack\.cloud$/.test(url) || (/^https:\/\/[^\s?#@]+[^\s?#@/]$/.test(url) && url === process.env.YOUTRACK_URL);
}

/** Whether this person may accept, drop and reopen work. It prevents accidents, and is not access control. */
export const isMaintainer = ({ maintainers }, login) => maintainers === null || maintainers.some((name) => name.toLowerCase() === login.toLowerCase());

/** What the IDs of the project's items start with. */
export const idPrefix = (config) => (config.tracker.type === "youtrack" ? config.tracker.project : "GH");

/** Where worktrees go: beside the main checkout unless the settings say otherwise. */
export function worktreesDir(config, mainCheckout) {
  return path.resolve(mainCheckout, config.worktreesDir ?? `../${path.basename(mainCheckout)}-worktrees`);
}
