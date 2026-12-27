// Tells people about a newer release, at most once a day. It never updates anything.
// A command only reads what was found earlier. The look itself runs in a process of its own, so that nobody waits for it.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { INSTALL_FROM, UPDATE, isOlder, version } from "./version.mjs";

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

/** The person's own ssh, found in the order that git uses. Git needs it if their settings turn https addresses into ssh ones. In batch mode it fails instead of asking. */
function quietSsh(env) {
  const { stdout } = spawnSync("git", ["config", "--get", "core.sshCommand"], { cwd: os.homedir(), env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  // GIT_SSH is the path of a program, and the others are command lines, which git gives to a shell.
  const program = env.GIT_SSH ? `'${env.GIT_SSH.replaceAll("'", "'\\''")}'` : "ssh";
  const command = env.GIT_SSH_COMMAND || stdout?.trim() || program;
  // PuTTY's plink has its own word for it.
  return `${command} ${/plink/i.test(command) ? "-batch" : "-oBatchMode=yes"}`;
}

/** The newest release that this person can see, or null: no connection, no access, or no release. It never asks for a password. */
export function newestRelease({ source = INSTALL_FROM, env = process.env, seconds = 20 } = {}) {
  const { status, stdout } = spawnSync("git", ["-c", "credential.interactive=false", "ls-remote", "--tags", "--refs", source, "v*"], {
    // Not in the project: its git settings are no business of this.
    cwd: os.homedir(),
    // An empty GIT_ASKPASS also turns off the other programs that git would ask.
    env: { ...env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never", GIT_SSH_COMMAND: quietSsh(env), SSH_ASKPASS_REQUIRE: "never" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: seconds * 1000,
    windowsHide: true,
  });
  if (status !== 0) return null;
  const versions = [...stdout.matchAll(/\trefs\/tags\/v(\d+\.\d+\.\d+)\r?$/gm)].map((match) => match[1]);
  return versions.reduce((newest, one) => (newest === null || isOlder(newest, one) ? one : newest), null);
}

/** The hidden `look-for-update` command. */
export function look({ env = process.env, source } = {}) {
  const newest = newestRelease({ source, env });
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
