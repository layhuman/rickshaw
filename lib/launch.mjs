// Starting a worker in another agent tool, and noticing when it stops.
//
// `part --worker` and `return --worker` start a supervisor that outlives them. It runs the tool,
// enforces the time limit and records the end. Its files are in `rickshaw/` in the git folder
// that all worktrees share:
//   <part>.json    { pid, worker, started, ended?, reason? }
//   <part>.txt     the prompt
//   <part>.settings.json   the tool's settings for this run, if it takes a file
//   <part>.stop    { pid, started } of the run that `rickshaw stop` wants to end
//   <part>.log     what the worker did, one line at a time as it happens
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";
import { Git } from "./git.mjs";
import { eachLine, progressOf } from "./progress.mjs";
import { CliError } from "./run.mjs";

const BIN = fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url));
const WINDOWS = process.platform === "win32";
const STOPPED = "it was stopped on request";
const sleep = (time) => new Promise((resolve) => setTimeout(resolve, time));

/** Commands every worker may run. A project adds its own with "commands". */
const COMMANDS = [
  "rickshaw done*", "rickshaw blocked*",
  "git status*", "git diff*", "git log*", "git show*", "git add*", "git commit*", "git restore*", "git mv*", "git rm*", "git branch --show-current",
  "cd *", "echo *", "pwd", "ls*", "cat *", "head *", "tail *", "wc *", "grep *", "rg *",
];

/** What no worker may do, even if the person's own settings for the tool allow it. */
const FORBIDDEN = ["git push"];

/**
 * Tool name -> how to run it, as { args, env, input }. `input` goes to its standard input.
 * `save` stores settings in a file and returns its path.
 */
const TOOLS = {
  kilo(worker, { part, prompt }) {
    const allow = Object.fromEntries(commandsOf(worker).map((pattern) => [pattern, "allow"]));
    const permission = {
      // The last matching rule wins, so the refusal of everything else comes first.
      "*": "deny",
      ...Object.fromEntries(["read", "glob", "grep", "list", "edit", "todowrite", "todoread", "skill"].map((tool) => [tool, "allow"])),
      bash: { "*": "deny", ...allow },
      // Kilo asks about this one even after the general refusal, and asking ends an unattended run.
      external_directory: "deny",
    };
    // An agent of its own, because rules merged into the user's settings could end up in another order.
    const agent = { "rickshaw-worker": { mode: "primary", description: "Builds one part of an item", permission } };
    return {
      args: ["run", "--agent", "rickshaw-worker", "-m", worker.model, "--title", part],
      env: { KILO_CONFIG_CONTENT: JSON.stringify({ agent }) },
      input: prompt,
    };
  },

  claude(worker, { prompt, save }) {
    const permissions = {
      allow: ["Read", "Glob", "Grep", "Edit", "Write", "Skill", ...commandsOf(worker).map((pattern) => `Bash(${pattern.replace(/ ?\*$/, ":*")})`)],
      deny: ["WebFetch", "WebSearch", ...FORBIDDEN.map((command) => `Bash(${command}:*)`)],
    };
    // "dontAsk" refuses whatever is not allowed. The project's own "ask" rules count as refusals too.
    return { args: ["-p", "--output-format", "stream-json", "--verbose", "--model", worker.model, "--permission-mode", "dontAsk", "--strict-mcp-config", "--settings", save({ permissions })], input: prompt };
  },

  agy(worker, { prompt, save }) {
    const permissions = {
      allow: commandsOf(worker).map((pattern) => `command(${pattern.replace(/ ?\*$/, "")})`),
      deny: ["read_url(*)", "execute_url(*)", "download_url(*)", "mcp(*)", ...FORBIDDEN.map((command) => `command(${command})`)],
    };
    // Without a terminal, Antigravity ends the run at the first command it would have to ask about,
    // and still reports success. Its output says that it did.
    return { args: ["--model", worker.model, "--mode", "accept-edits", "--settings", save({ permissions }), "--output-format", "stream-json", "-p", prompt] };
  },
};

export const commandsOf = (worker) => [...COMMANDS, ...worker.commands];

const filesOf = (git, part) => {
  const base = path.join(git.sharedDir(), "rickshaw", part);
  return { state: `${base}.json`, prompt: `${base}.txt`, settings: `${base}.settings.json`, stop: `${base}.stop`, log: `${base}.log` };
};

/** The worker process of a part, or null when none was started for its current round. */
export function readRun(git, part) {
  const files = filesOf(git, part);
  const run = readStateFile(files.state, part);
  if (!run) return null;
  const alive = !run.ended && isAlive(run.pid);
  return { ...run, alive, log: files.log, reason: run.reason ?? "it was interrupted" };
}

/** Another process may be writing the file at this moment, and then it is empty or cut off. So look again for a second. */
function readStateFile(file, part) {
  for (let left = 20; ; left -= 1) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      // Windows refuses to open a file while another process replaces or deletes it.
      if (!(error instanceof SyntaxError) && !["EPERM", "EBUSY"].includes(error.code)) throw error;
      if (left <= 0) throw new CliError(`${file} cannot be read, so the state of the worker of ${part} is unknown. Check that this worker has stopped and delete the file. If ${part} has no signal yet, then run \`rickshaw blocked "its worker was lost"\` in its worktree, so that it can be sent back.`);
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
}

/** The parts that have files from a started worker, including parts whose branch is gone. */
export function recordedParts(git) {
  const dir = path.join(git.sharedDir(), "rickshaw");
  if (!fs.existsSync(dir)) return [];
  return [...new Set(fs.readdirSync(dir).map((file) => file.split(".")[0]))];
}

export function forgetRun(git, part) {
  for (const file of Object.values(filesOf(git, part))) fs.rmSync(file, { force: true });
}

/** A worker may still be writing its last words after it has signalled. */
export async function untilStopped(git, part, seconds = 30) {
  for (let left = seconds * 4; readRun(git, part)?.alive; left -= 1) {
    if (left <= 0) throw new CliError(`The worker of ${part} is still running. Try again when it has stopped, or stop it with \`rickshaw stop ${part}\`.`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/**
 * Asks the supervisor of a part's worker to end it, and waits until it has. Only the supervisor can be sure which
 * process is the worker: the recorded number may belong to another process by now, so nothing is ended by that number.
 * Returns the run as it was before, whether or not there was something to stop.
 */
export async function stopRun(git, part, { answer = 15, end = 30 } = {}) {
  const run = readRun(git, part);
  if (!run?.alive) return run;
  const { stop, state } = filesOf(git, part);
  const until = async (isTrue, seconds) => {
    for (const deadline = Date.now() + seconds * 1000; Date.now() < deadline; ) {
      if (isTrue()) return true;
      await sleep(200);
    }
    return isTrue();
  };
  const isOver = () => {
    const now = readRun(git, part);
    return !now?.alive || now.started !== run.started;
  };
  fs.writeFileSync(stop, JSON.stringify({ pid: run.pid, started: run.started }));
  await until(() => !fs.existsSync(stop) || isOver(), answer);
  // Removing the request says that it was seen. Whoever removes it decides, so that both sides agree.
  if (removed(stop) && !isOver()) {
    throw new CliError(`Nothing was stopped: process ${run.pid}, which is recorded for the worker of ${part}, does not answer. It may be another program that got the same number, or a worker that an older Rickshaw started. Look at what it is. If it is the worker, end it yourself. If it is not, delete ${state} and run \`rickshaw blocked "its worker was lost"\` in the part's worktree. Then the part can be sent back.`);
  }
  if (!(await until(isOver, end))) throw new CliError(`The worker of ${part} was told to stop, but it is still running. Look again with \`rickshaw status\` in a moment. Its log: ${run.log}`);
  return run;
}

/** Whether this call is the one that removed the file. */
function removed(file) {
  try {
    fs.unlinkSync(file);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/** For the supervisor: whether `rickshaw stop` asked for this run to end. Takes the request away. */
function isAskedToStop(git, part) {
  const { stop } = filesOf(git, part);
  try {
    const asked = JSON.parse(fs.readFileSync(stop, "utf8"));
    return asked.pid === process.pid && asked.started === readRun(git, part)?.started && removed(stop);
  } catch {
    // Usually there is no request. One that is being written at this moment is read the next time.
    return false;
  }
}

/** Checks everything that can be checked before a worker is started. `parts` are those of all items, for `atOnce`. */
export function findWorker(git, config, name, parts) {
  const worker = config.workers[name];
  if (!worker) {
    const known = Object.keys(config.workers);
    throw new CliError(`There is no worker "${name}" in the settings. ${known.length > 0 ? `There is: ${known.join(", ")}.` : 'Add one under "workers".'}`);
  }
  if (!onPath(worker.tool)) throw new CliError(`\`${worker.tool}\` was not found. Install it, or start the worker by hand without --worker.`);
  const busy = parts.map((part) => ({ part: part.name, run: readRun(git, part.name) })).filter(({ run }) => run?.alive && run.worker === name);
  if (busy.length >= worker.atOnce) throw new CliError(`${name} is already working on ${busy.map(({ part }) => part).join(", ")}, and "atOnce" allows ${worker.atOnce} at a time. Wait until one has stopped, or choose another worker.`);
  return worker;
}

export function launch(git, part, workerName, worktree, prompt) {
  const files = filesOf(git, part);
  fs.mkdirSync(path.dirname(files.state), { recursive: true });
  fs.rmSync(files.stop, { force: true });
  fs.writeFileSync(files.prompt, prompt);
  const log = fs.openSync(files.log, "w");
  const child = spawn(process.execPath, [BIN, "supervise", part, workerName], { cwd: worktree, detached: true, stdio: ["ignore", log, log], windowsHide: true });
  fs.closeSync(log);
  child.unref();
  fs.writeFileSync(files.state, JSON.stringify({ pid: child.pid, worker: workerName, started: new Date().toISOString() }));
  return files.log;
}

/** The hidden `supervise` command: runs the tool in the part's worktree until it stops. */
export async function supervise([part, workerName]) {
  const git = Git.open(process.cwd());
  const worker = loadConfig(git.cwd, git.mainCheckout()).workers[workerName];
  const files = filesOf(git, part);
  const save = (settings) => {
    fs.writeFileSync(files.settings, JSON.stringify(settings));
    return files.settings;
  };
  const { args, env, input = "" } = TOOLS[worker.tool](worker, { part, prompt: fs.readFileSync(files.prompt, "utf8"), save });
  // npm installs commands as .cmd files on Windows, which need a shell. Quoting covers folders with
  // spaces; everything else in the arguments comes from checked settings.
  const shell = onPath(worker.tool).endsWith(".cmd");
  const child = spawn(worker.tool, shell ? args.map((arg) => `"${arg}"`) : args, {
    cwd: git.cwd,
    // Some tools, Kilo among them, take their folder from PWD, which spawn does not update.
    env: { ...process.env, PWD: git.cwd, ...env },
    stdio: "pipe",
    shell,
    detached: !WINDOWS,
    windowsHide: true,
  });
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  const progress = progressOf(worker.tool, git.cwd);
  for (const stream of [child.stdout, child.stderr]) {
    eachLine(stream, (line) => {
      for (const one of progress(line)) process.stdout.write(`${new Date().toTimeString().slice(0, 8)} ${one}\n`);
    });
  }

  let why = null;
  let stopping = null;
  const stop = (reason) => {
    // Once the tool has ended, its number may belong to another process.
    if (stopping || !child.pid || child.exitCode !== null || child.signalCode !== null) return;
    why = reason;
    stopping = stopTree(child.pid);
  };
  const timer = setTimeout(stop, worker.timeout * 60_000, `it ran longer than ${worker.timeout} minutes`);
  const requests = setInterval(() => {
    if (!stopping && child.exitCode === null && child.signalCode === null && isAskedToStop(git, part)) stop(STOPPED);
  }, 500);
  let reason = await new Promise((resolve) => {
    child.on("error", (error) => resolve(`it could not be started: ${error.message}`));
    const ended = (code) => resolve(why ?? `it ended with exit code ${code}`);
    child.on("close", ended);
    // Something the worker left running can keep the output open, so "close" may never come.
    child.on("exit", (code) => setTimeout(ended, 2000, code).unref());
  });
  clearInterval(requests);
  // The run is over only when everything that is being stopped has stopped.
  const left = (await stopping) ?? [];
  if (left.length > 0) reason += `, but these processes of it could not be ended: ${left.join(", ")}`;
  clearTimeout(timer);
  child.stdout.destroy();
  child.stderr.destroy();

  // The part may have been sent back and started again in the meantime.
  const run = readRun(git, part);
  if (run?.pid === process.pid) {
    const { pid, worker: name, started } = run;
    fs.writeFileSync(files.state, JSON.stringify({ pid, worker: name, started, ended: new Date().toISOString(), reason }));
  }
}

/**
 * Ends the tool and everything it started, and returns the numbers of the processes that would not end.
 * What detached itself and lost its parent before this cannot be found.
 */
async function stopTree(pid) {
  if (WINDOWS) {
    spawnSync("taskkill", ["/pid", String(pid), "/t", "/f"], { windowsHide: true });
    return [];
  }
  const family = new Map();
  // Looked up each time, because a process can start others while it is being stopped.
  const alive = () => {
    const all = processes();
    // Without `ps`, only the tool's own group is known.
    if (!all) return signal(-pid, 0) ? [-pid] : [];
    return familyOf(pid, all, family);
  };
  const endAll = async (name, seconds) => {
    let left = alive();
    for (const one of left) signal(one, name);
    for (const deadline = Date.now() + seconds * 1000; left.length > 0 && Date.now() < deadline; ) {
      await sleep(200);
      left = alive();
      if (name === "SIGKILL") for (const one of left) signal(one, name);
    }
    return left;
  };
  if ((await endAll("SIGTERM", 5)).length === 0) return [];
  return (await endAll("SIGKILL", 3)).map(Math.abs);
}

/**
 * The numbers of the processes that belong to `root`: its descendants, and the groups they lead. `family` remembers
 * them from one look to the next, because a process whose parent has ended no longer shows where it came from.
 */
export function familyOf(root, all, family) {
  const isSame = (one) => Math.abs(family.get(one.pid) - one.started) <= 2000;
  // A number that now belongs to a younger process says nothing about its descendants or its group.
  const reused = new Set(all.filter((one) => family.has(one.pid) && !isSame(one)).map((one) => one.pid));
  const belongs = (one) => [one.pid, one.parent, one.group].some((number) => (number === root || family.has(number)) && !reused.has(number));
  for (let found = true; found; ) {
    found = false;
    for (const one of all) {
      if (family.has(one.pid) || !belongs(one)) continue;
      family.set(one.pid, one.started);
      found = true;
    }
  }
  return all.filter((one) => family.has(one.pid) && !reused.has(one.pid) && !one.isZombie).map((one) => one.pid);
}

/** Every process on Linux and macOS, or null without `ps`. `started` is in milliseconds, and can differ by a second between two looks. */
function processes() {
  const { status, stdout } = spawnSync("ps", ["-A", ...["pid", "ppid", "pgid", "stat", "lstart"].flatMap((name) => ["-o", `${name}=`])], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, maxBuffer: 64 * 1024 * 1024 });
  if (status !== 0) return null;
  return stdout.split("\n").flatMap((line) => {
    const [, pid, parent, group, stat, started] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/.exec(line) ?? [];
    return pid ? [{ pid: Number(pid), parent: Number(parent), group: Number(group), isZombie: stat.startsWith("Z"), started: Date.parse(started) }] : [];
  });
}

/** Sends a signal, and returns whether there was a process to get it. */
function signal(pid, name) {
  try {
    process.kill(pid, name);
    return true;
  } catch (error) {
    // Not allowed: it exists, but runs as someone else.
    if (error.code === "EPERM") return true;
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

/** Where a command is installed, or null. */
export function onPath(command) {
  const names = WINDOWS ? [`${command}.exe`, `${command}.cmd`] : [command];
  const places = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean).flatMap((dir) => names.map((name) => path.join(dir, name)));
  return places.find((place) => fs.existsSync(place)) ?? null;
}
