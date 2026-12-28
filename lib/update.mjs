// Tells people about a newer release, at most once a day. It never updates anything.
// A command only reads what was found earlier. The look itself runs in a process of its own, so that nobody waits for it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE, REGISTRY, UPDATE, isOlder, version } from "./version.mjs";

const BIN = fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url));
const DAY = 24 * 60 * 60 * 1000;

/** Whether to leave the person alone: they asked for it, or nobody is there to read it. `RICKSHAW_RUN` marks a started worker. */
export const isQuiet = (env = process.env) => ["RICKSHAW_NO_UPDATE_CHECK", "CI", "RICKSHAW_RUN"].some((name) => env[name] && !["0", "false"].includes(env[name].toLowerCase()));

/** Outside every project. `seen` is written by commands, `newest` by the look, so that neither overwrites the other. */
function filesIn(env, platform = process.platform) {
  const cache = platform === "win32" ? env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local") : env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  const dir = path.join(cache, "rickshaw");
  return { dir, seen: path.join(dir, "update-seen.json"), newest: path.join(dir, "update-newest.json") };
}

/** Missing or damaged is the same as never. */
function read(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) ?? {};
  } catch {
    return {};
  }
}

/** The registry endpoint for the latest release, honoring `npm_config_registry` when set. */
function registryUrl(env) {
  const base = env.npm_config_registry?.trim() || REGISTRY;
  try {
    const url = new URL(`${PACKAGE}/latest`, base.endsWith("/") ? base : `${base}/`);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

/** The newest release in the npm registry, or null: no connection, bad answer, or no release. Sends no credentials. */
export async function newestRelease({ source, env = process.env, seconds = 20 } = {}) {
  const url = source ?? registryUrl(env);
  if (!url) return null;
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(seconds * 1000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    const data = await response.json();
    const found = data?.version;
    return typeof found === "string" && /^\d+\.\d+\.\d+$/.test(found) ? found : null;
  } catch {
    return null;
  }
}

/** The hidden `look-for-update` command. */
export async function look({ env = process.env, source } = {}) {
  const newest = await newestRelease({ source, env });
  if (!newest) return;
  const files = filesIn(env);
  fs.mkdirSync(files.dir, { recursive: true });
  fs.writeFileSync(files.newest, JSON.stringify({ version: newest }));
}

function lookLater(env) {
  // At home, because on Windows a process keeps its folder from being removed.
  const child = spawn(process.execPath, [BIN, "look-for-update"], { cwd: os.homedir(), env, detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
}

/** Says that there is a newer release, and starts a look, each at most once a day. Whatever goes wrong here, the command goes on. */
export function suggestUpdate({ env = process.env, now = Date.now(), own = version(), later = lookLater } = {}) {
  if (isQuiet(env)) return;
  try {
    const files = filesIn(env);
    const seen = read(files.seen);
    const { version: newest } = read(files.newest);
    // A time in the future comes from a clock that was wrong.
    const isDue = (time) => !(time <= now && now - time < DAY);
    const tell = typeof newest === "string" && isOlder(own, newest) && isDue(seen.told);
    const search = isDue(seen.looked);
    if (!tell && !search) return;
    // Written first: if this fails, every command would tell and look again.
    fs.mkdirSync(files.dir, { recursive: true });
    fs.writeFileSync(files.seen, JSON.stringify({ told: tell ? now : seen.told, looked: search ? now : seen.looked }));
    if (tell) process.stderr.write(`rickshaw: version ${newest} is out, and yours is ${own}. To update: ${UPDATE}\n`);
    if (search) later(env);
  } catch {
    // A suggestion is never worth a failed command.
  }
}
