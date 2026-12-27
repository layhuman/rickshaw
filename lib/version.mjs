// Which version of Rickshaw this is, and which one a project's skills came from.
import fs from "node:fs";
import path from "node:path";

/** The repository with the packaged releases. `npm run deliver` fills it. */
export const INSTALL_FROM = "https://github.com/deepblue-research/rickshaw.git";
export const UPDATE = `npm install -g git+${INSTALL_FROM}`;

const STAMP = /\n<!-- Installed by rickshaw (\S+)\. Do not edit: changes are lost on upgrade\. ([0-9a-f]{12}) -->\n$/;

export const stampOf = (version, digest) => `\n<!-- Installed by rickshaw ${version}. Do not edit: changes are lost on upgrade. ${digest} -->\n`;

/** The parts of an installed file: { text, version, digest }, or null for a file without a stamp. */
export function readStamp(content) {
  const whole = content.replace(/\r\n/g, "\n");
  const match = STAMP.exec(whole);
  return match && { text: whole.slice(0, match.index), version: match[1], digest: match[2] };
}

export function version() {
  return JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
}

/** The version the project's skills were installed with, or null. */
export function projectVersion(root) {
  try {
    return readStamp(fs.readFileSync(path.join(root, ".agents/skills/rickshaw-lead/SKILL.md"), "utf8"))?.version ?? null;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export function isOlder(a, b) {
  const [left, right] = [a, b].map((one) => one.split(/[.-]/).slice(0, 3).map(Number));
  const at = left.findIndex((number, i) => number !== right[i]);
  return at !== -1 && left[at] < right[at];
}
