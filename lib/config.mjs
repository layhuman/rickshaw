import fs from "node:fs";
import path from "node:path";
import { CliError } from "./run.mjs";

export const CONFIG_FILE = ".rickshaw/project.json";
export const STATUSES = ["Decide", "Todo", "Doing", "In Review", "Merged", "Staged", "Live", "Dropped"];

const DEFAULTS = { mainBranch: "main", itemsDir: "docs/items", maxParts: 3, install: null, worktreesDir: null };

export function loadConfig(root) {
  const file = path.join(root, CONFIG_FILE);
  let raw;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new CliError(`This project has no ${CONFIG_FILE}. Run \`rickshaw install\` and fill it in.`);
  }
  let settings;
  try {
    settings = JSON.parse(raw);
  } catch (error) {
    throw new CliError(`${CONFIG_FILE} is not valid JSON: ${error.message}`);
  }
  return checkConfig(settings);
}

export function checkConfig(settings) {
  const problems = [];
  const config = { ...DEFAULTS, ...settings };
  const text = (value) => typeof value === "string" && value.trim() !== "" && !value.startsWith("<");

  for (const key of Object.keys(settings)) {
    if (!(key in DEFAULTS) && key !== "verify" && key !== "tracker") problems.push(`"${key}" is not a known setting`);
  }
  if (!text(config.verify)) problems.push('"verify" must be the command that checks a branch');
  if (!text(config.mainBranch)) problems.push('"mainBranch" must be a branch name');
  if (!text(config.itemsDir) || path.isAbsolute(config.itemsDir) || config.itemsDir.split(/[\\/]/).includes("..")) {
    problems.push('"itemsDir" must be a folder inside the project');
  }
  if (config.install !== null && !text(config.install)) problems.push('"install" must be a command, or left out');
  if (config.worktreesDir !== null && !text(config.worktreesDir)) problems.push('"worktreesDir" must be a folder, or left out');
  if (!Number.isInteger(config.maxParts) || config.maxParts < 1) problems.push('"maxParts" must be a whole number above 0');

  const tracker = config.tracker ?? {};
  if (tracker.type !== "github-projects") {
    problems.push('"tracker.type" must be "github-projects", the only tracker this version supports');
  } else {
    if (!text(tracker.owner)) problems.push('"tracker.owner" must be the GitHub user or organization that owns the board');
    if (!/^[\w.-]+\/[\w.-]+$/.test(tracker.repo ?? "")) problems.push('"tracker.repo" must look like "owner/name"');
    if (!Number.isInteger(tracker.project)) problems.push('"tracker.project" must be the number of the board');
  }
  for (const status of Object.keys(tracker.columns ?? {})) {
    if (!STATUSES.includes(status)) problems.push(`"tracker.columns" names an unknown status "${status}"`);
  }

  if (problems.length > 0) throw new CliError(`${CONFIG_FILE} needs fixing:\n- ${problems.join("\n- ")}`);
  config.itemsDir = config.itemsDir.replace(/\\/g, "/").replace(/\/+$/, "");
  return config;
}

/** Where worktrees go: beside the main checkout unless the settings say otherwise. */
export function worktreesDir(config, mainCheckout) {
  return path.resolve(mainCheckout, config.worktreesDir ?? `../${path.basename(mainCheckout)}-worktrees`);
}
