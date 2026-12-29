// Starting a worker in another agent tool, and noticing when it stops.
//
// `part --worker` and `return --worker` start a supervisor that outlives them. It runs the tool,
// enforces the time limit and records the end. Its files are in `rickshaw/` in the git folder
// that all worktrees share:
//   <part>.json    { pid, worker, started, isStopping?, ended?, reason?, left? }; pid is the supervisor's
//   <part>.txt     the prompt
//   <part>.settings.json   the tool's settings for this run, if it takes a file
//   <part>.stop    { pid, started } of the run that `rickshaw stop` wants to end
//   <part>.log     what the worker did, one line at a time as it happens
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";
import { Git } from "./git.mjs";
import { eachLine, progressOf } from "./progress.mjs";
import { CliError } from "./run.mjs";

const BIN = fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url));
const WINDOWS = process.platform === "win32";
/** What a worker starts inherits this variable. On Linux, that shows where a process came from, even after its parent has ended. */
const MARK = "RICKSHAW_RUN";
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
  const look = () => {
    const run = readStateFile(files.state, part);
    return run && { ...run, alive: !run.ended && isAlive(run.pid) };
  };
  let run = look();
  // The supervisor may have written the end and exited after the file was read. It writes nothing later, so a second look is certain.
  if (run && !run.ended && !run.alive) run = look();
  if (!run) return null;
  const { reason = "it was interrupted", left = [] } = run;
  return { ...run, left, log: files.log, reason: left.length === 0 ? reason : `${reason}, but these processes that it started could not be ended: ${left.join(", ")}` };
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
    pause();
  }
}

const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);

/** Windows refuses to write or delete a file that another process has open at this moment. */
function patiently(action) {
  for (let left = 20; ; left -= 1) {
    try {
      return action();
    } catch (error) {
      if (!["EPERM", "EBUSY"].includes(error.code) || left <= 0) throw error;
    }
    pause();
  }
}

/** The parts that have files from a started worker, including parts whose branch is gone. */
export function recordedParts(git) {
  const dir = path.join(git.sharedDir(), "rickshaw");
  if (!fs.existsSync(dir)) return [];
  return [...new Set(fs.readdirSync(dir).map((file) => file.split(".")[0]))];
}

export function forgetRun(git, part) {
  for (const file of Object.values(filesOf(git, part))) patiently(() => fs.rmSync(file, { force: true }));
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
  const isSeen = () => isOver() || readRun(git, part)?.isStopping === true;
  patiently(() => fs.writeFileSync(stop, JSON.stringify({ pid: run.pid, started: run.started })));
  await until(isSeen, answer);
  // The supervisor takes the request away before it says that it is stopping. So give it a moment if the request is gone.
  const isUnseen = removed(stop) ? !isSeen() : !(await until(isSeen, 3));
  const advice = `Process ${run.pid} should be the one that watches the worker of ${part}. Look at what it is.
- If it is \`rickshaw supervise ${part}\`, it may be from an older Rickshaw. End the agent tool that it started, not the process itself, or the tool goes on alone. The part then shows as blocked.
- If it is another program, leave it alone. Make sure that the worker has ended, delete ${state} and run \`rickshaw blocked "its worker was lost"\` in the part's worktree. Then the part can be sent back.`;
  if (isUnseen) throw new CliError(`Nothing was stopped, because process ${run.pid} does not answer. ${advice}`);
  if (!(await until(isOver, end))) throw new CliError(`The worker of ${part} was told to stop, but it is still running. Rickshaw keeps trying, so look again with \`rickshaw status\` in a moment. Its log: ${run.log}\nIf nothing changes: ${advice}`);
  return run;
}

/** Whether this call is the one that removed the file. */
function removed(file) {
  try {
    patiently(() => fs.unlinkSync(file));
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

/** For the supervisor: whether `rickshaw stop` asked for this run to end. Takes the request away, and says that it was seen. */
function isAskedToStop(git, part) {
  const { stop, state } = filesOf(git, part);
  try {
    const asked = JSON.parse(fs.readFileSync(stop, "utf8"));
    const { pid, worker, started } = readRun(git, part) ?? {};
    if (pid !== process.pid || asked.pid !== pid || asked.started !== started || !removed(stop)) return false;
    patiently(() => fs.writeFileSync(state, JSON.stringify({ pid, worker, started, isStopping: true })));
    return true;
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
  const mark = randomUUID();
  const child = spawn(worker.tool, shell ? args.map((arg) => `"${arg}"`) : args, {
    cwd: git.cwd,
    // Some tools, Kilo among them, take their folder from PWD, which spawn does not update.
    env: { ...process.env, PWD: git.cwd, ...env, [MARK]: mark },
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

  // Once the tool has ended, its number may belong to another process.
  const isRunning = () => child.pid !== undefined && child.exitCode === null && child.signalCode === null;
  let why = null;
  let left = [];
  let stopping = null;
  const stop = (reason) => {
    if (stopping) return;
    // Asked just after the tool ended by itself, this still ends what it left behind.
    if (isRunning()) why = reason;
    stopping = stopTree(child.pid, isRunning, mark).then((those) => {
      left = those;
      if (!isRunning()) return;
      stopping = null;
      process.stdout.write("The worker could not be ended. Rickshaw tries again in 5 seconds.\n");
      setTimeout(() => isRunning() && stop(reason), 5000).unref();
    });
  };
  const timer = setTimeout(stop, worker.timeout * 60_000, `it ran longer than ${worker.timeout} minutes`);
  const requests = setInterval(() => {
    if (isAskedToStop(git, part)) stop(STOPPED);
  }, 500);
  const reason = await new Promise((resolve) => {
    child.on("error", (error) => resolve(`it could not be started: ${error.message}`));
    const ended = (code) => resolve(why ?? `it ended with exit code ${code}`);
    child.on("close", ended);
    // Something the worker left running can keep the output open, so "close" may never come.
    child.on("exit", (code) => setTimeout(ended, 2000, code).unref());
  });
  clearInterval(requests);
  clearTimeout(timer);
  // The run is over only when everything that is being stopped has stopped.
  await stopping;
  // The tool may have ended after an attempt that failed.
  left = left.filter((one) => one !== child.pid && isAlive(one));
  child.stdout.destroy();
  child.stderr.destroy();

  // The part may have been sent back and started again in the meantime.
  const run = readRun(git, part);
  if (run?.pid === process.pid) {
    const { pid, worker: name, started } = run;
    patiently(() => fs.writeFileSync(files.state, JSON.stringify({ pid, worker: name, started, ended: new Date().toISOString(), reason, left })));
  }
}

/**
 * Ends the tool and what it started, and returns the numbers of the processes that would not end. On macOS and Windows,
 * a process whose own parent has ended before this may not be found.
 */
async function stopTree(root, isRootRunning, mark) {
  if (WINDOWS) {
    if (isRootRunning()) {
      const { status, stderr } = spawnSync("taskkill", ["/pid", String(root), "/t", "/f"], { encoding: "utf8", windowsHide: true });
      if (status !== 0) process.stdout.write(`taskkill could not end everything: ${stderr}\n`);
    }
    await untilTrue(() => !isRootRunning(), 5);
    return isRootRunning() ? [root] : [];
  }
  const family = new Map();
  // Looked up each time, because a process can start others while it is being stopped.
  const alive = () => {
    let all;
    try {
      all = processes(mark);
    } catch (error) {
      process.stdout.write(`${error.message}\n`);
      // The tool is certain. What else it started stays unknown.
      return isRootRunning() ? [root] : [];
    }
    const tool = isRootRunning() && all.find((one) => one.pid === root);
    // The tool itself is certain, whatever is remembered about its number.
    if (tool) family.set(root, tool.started);
    return familyOf(all, family);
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
  const left = (await endAll("SIGTERM", 5)).length === 0 ? [] : await endAll("SIGKILL", 3);
  // Node hears a moment later that the tool has ended.
  if (!left.includes(root)) await untilTrue(() => !isRootRunning(), 2);
  return left;
}

async function untilTrue(isTrue, seconds) {
  for (const deadline = Date.now() + seconds * 1000; !isTrue() && Date.now() < deadline; ) await sleep(50);
}

/**
 * The numbers of the processes that belong to a worker: those with its mark, and the descendants and groups of those in
 * `family`. That remembers when each one started, from one look to the next, because a process whose parent has ended
 * no longer shows where it came from, and because a number can be used again.
 */
export function familyOf(all, family) {
  for (const one of all) if (family.has(one.pid) && family.get(one.pid) !== one.started) family.delete(one.pid);
  for (let found = true; found; ) {
    found = false;
    for (const one of all) {
      if (family.has(one.pid) || !(one.isMarked || family.has(one.parent) || family.has(one.group))) continue;
      family.set(one.pid, one.started);
      found = true;
    }
  }
  const pids = new Set(all.map((one) => one.pid));
  for (const pid of family.keys()) if (!pids.has(pid)) family.delete(pid);
  return all.filter((one) => family.has(one.pid) && !one.isZombie).map((one) => one.pid);
}

/** Every process on Linux and macOS, except this one. `started` only says whether it is the same process as before. */
function processes(mark) {
  const all = process.platform === "linux" ? fromProc(mark) : fromPs();
  return all.filter((one) => one.pid !== process.pid);
}

function fromProc(mark) {
  return fs.readdirSync("/proc").filter((name) => /^\d+$/.test(name)).flatMap((pid) => {
    let stat;
    try {
      stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    } catch {
      return []; // It has just ended.
    }
    // The name of the program comes second, in brackets, and may hold anything.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    let isMarked = false;
    try {
      isMarked = fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0").includes(`${MARK}=${mark}`);
    } catch {
      // It belongs to someone else.
    }
    return [{ pid: Number(pid), isZombie: ["Z", "X"].includes(fields[0]), parent: Number(fields[1]), group: Number(fields[2]), started: fields[19], isMarked }];
  });
}

function fromPs() {
  const { status, stdout, stderr, error } = spawnSync("ps", ["-A", ...["pid", "ppid", "pgid", "stat", "lstart"].flatMap((name) => ["-o", `${name}=`])], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, maxBuffer: 64 * 1024 * 1024 });
  if (status !== 0) throw new Error(`The processes cannot be listed: ${error?.message ?? stderr}`);
  return stdout.split("\n").flatMap((line) => {
    const [, pid, parent, group, stat, started] = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line) ?? [];
    return pid ? [{ pid: Number(pid), parent: Number(parent), group: Number(group), isZombie: stat.startsWith("Z"), started, isMarked: false }] : [];
  });
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
  } catch (error) {
    // It has just ended, or it runs as someone else and is then reported as left.
    if (!["ESRCH", "EPERM"].includes(error.code)) throw error;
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
