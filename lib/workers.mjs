// Commands about parts: `part`, `done`, `blocked`, `status`, `wait`, `watch`, `stop` and `return`.
import fs from "node:fs";
import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { parseArgs } from "node:util";
import { idPrefix, loadConfig, worktreesDir } from "./config.mjs";
import { Git } from "./git.mjs";
import { hasBrief, itemPath, parseId, parsePart, partName, section, typedPart } from "./items.mjs";
import { requireLead } from "./lead.mjs";
import { commandsOf, findWorker, launch, readRun, stopRun, untilStopped } from "./launch.mjs";
import { activeParts, blockedBranch, clearSignals, describePart, indent, itemBranch, listAllParts, listParts, listVisibleParts, newRound, readState, readyBranch, setSkipped, shorten } from "./parts.mjs";
import { returnPrompt, startPrompt, unattended } from "./prompts.mjs";
import { CliError, runProjectCommand, searchProjectCommand } from "./run.mjs";
import { installOn } from "./worktrees.mjs";

const EXIT_BLOCKED = 2;
const EXIT_TIMEOUT = 3;
/** How much of a log `watch` shows when it starts. */
const FIRST_LINES = 20;

// Without a result: what a command returns becomes its exit code.
const say = (text) => void process.stdout.write(`${text}\n`);
const note = (text) => void process.stderr.write(`${text}\n`);

function open() {
  const git = Git.open(process.cwd());
  return { git, config: loadConfig(git.cwd, git.mainCheckout()) };
}

export function part(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { "branch-only": { type: "boolean" }, worker: { type: "string" } } });
  if (values.worker && values["branch-only"]) throw new CliError("--worker needs a worktree made by Rickshaw, so it cannot go with --branch-only.");
  const { git, config } = open();
  const id = parseId(positionals[0], idPrefix(config));
  const number = Number(positionals[1]);
  if (!Number.isInteger(number) || number < 1) throw new CliError("Give the part a number: `rickshaw part GH-24 1`.");
  requireLead(git);

  const branch = itemBranch(git, id);
  const itemFile = itemPath(config, id);
  const committed = git.show(branch, itemFile);
  if (committed === null) throw new CliError(`${itemFile} is not committed on ${branch}. The worker would not see it.`);
  if (section(committed, "Acceptance checks") === "") throw new CliError(`${itemFile} has no acceptance checks yet. Write and commit them first.`);
  if (!hasBrief(committed, number)) throw new CliError(`${itemFile} has no committed "### Part ${number}: ..." heading under "Plan". Write and commit the brief first.`);

  const name = partName(id, number);
  if (git.branchCommit(name)) throw new CliError(`${name} already exists.`);
  const parts = listAllParts(git, config);
  if (values.worker) findWorker(git, config, values.worker, parts);
  const active = activeParts(parts, id);
  if (active.length >= config.maxParts) throw new CliError(`The limit is ${config.maxParts} parts under way, counted over all items here, and these are: ${active.map((other) => other.name).join(", ")}. Land one first.`);

  // This checkout may be on another item, with another command.
  const install = installOn(git, branch, config);
  let worktree = null;
  if (values["branch-only"]) {
    git.out("branch", name, branch);
  } else {
    worktree = path.join(worktreesDir(config, git.mainCheckout()), name);
    if (fs.existsSync(worktree)) throw new CliError(`${worktree} already exists.`);
    fs.mkdirSync(path.dirname(worktree), { recursive: true });
    git.out("worktree", "add", "-q", "-b", name, worktree, branch);
    if (install && !runProjectCommand(install, worktree)) {
      throw new CliError(`${worktree} was created, but \`${install}\` failed in it. Fix that before starting the worker.`);
    }
  }
  if (values.worker) checkAgain({ git, config }, name, values.worker, worktree);
  handOver({ git, config }, name, values.worker, worktree, startPrompt({ part: parsePart(name, idPrefix(config)), itemFile, worktree, install }));
}

/** The project's install command can take minutes, and another session may have started this worker meanwhile. */
function checkAgain({ git, config }, name, workerName, worktree) {
  try {
    findWorker(git, config, workerName, listAllParts(git, config));
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    throw new CliError(`${error.message}\n${name} was created in ${worktree}, but no worker was started. When one is free, run \`rickshaw blocked "no worker yet"\` there, then \`rickshaw return ${name} <file> --worker ${workerName}\` with a file that says: Follow .agents/skills/rickshaw-worker/SKILL.md and begin.`);
  }
}

/** Starts the worker, or prints the prompt for someone to paste. */
function handOver({ git, config }, name, workerName, worktree, prompt) {
  if (!workerName) return say(prompt);
  const log = launch(git, name, workerName, worktree, prompt + unattended(commandsOf(config.workers[workerName])));
  say(`${workerName} has started on ${name}. Its log: ${log}\nTo follow it in a terminal: rickshaw watch ${parsePart(name, idPrefix(config)).id}`);
}

/** The part whose branch is checked out here. */
function currentPart(git, config) {
  const branch = git.currentBranch();
  const found = parsePart(branch, idPrefix(config));
  if (!found) throw new CliError(`This is a worker's command. It runs on a part's branch such as GH-24-p1, not on "${branch || "a detached commit"}".`);
  const item = itemBranch(git, found.id);
  if (readState(git, item, found.name).state === "landed") throw new CliError(`${found.name} has already been merged by the lead.`);
  return { ...found, item };
}

export async function done(args) {
  parseArgs({ args });
  const { git, config } = open();
  const current = currentPart(git, config);
  if (!git.isClean()) throw new CliError("There are uncommitted changes. Commit them or remove them first.");
  const base = git.mergeBase(current.item, "HEAD");
  const commit = git.commit("HEAD");
  if (base === commit) throw new CliError("Nothing has been committed on this part yet.");

  const command = config.verify.replaceAll("{base}", base);
  note(`Running ${command}`);
  const { passed, found } = config.skipped === null ? { passed: runProjectCommand(command, git.cwd), found: [] } : await searchProjectCommand(command, git.cwd, config.skipped);
  if (!passed) throw new CliError(`\`${command}\` failed. Fix it, commit, and run \`rickshaw done\` again.`);
  if (!git.isClean() || git.commit("HEAD") !== commit) throw new CliError("The checks changed files. Commit or remove the changes, then run `rickshaw done` again.");

  clearSignals(git, current.name);
  // Before the signal, so that the lead never sees a part as ready without them.
  try {
    await setSkipped(git, current.name, found);
  } catch (error) {
    throw new CliError(`The checks passed, but ${current.name} is not marked as ready, because Rickshaw could not note which checks were skipped: ${error.message}\nSolve that and run \`rickshaw done\` again.`);
  }
  git.out("branch", readyBranch(current.name), commit);
  if (found.length > 0) say(`Some checks were skipped here. The lead sees these lines and runs them:\n${indent(shorten(found))}`);
  say(`${current.name} is ready at ${commit.slice(0, 7)}. Stop here: the lead reviews it next.`);
}

export function blocked(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const question = positionals.join(" ").trim();
  if (question === "") throw new CliError('Say what you need to know: `rickshaw blocked "<question>"`.');
  const { git, config } = open();
  const current = currentPart(git, config);
  const message = `blocked: ${current.name}\n\n${question}`;
  const commit = git.run(["commit-tree", "HEAD^{tree}", "-p", "HEAD", "-F", "-"], { input: message }).out;
  clearSignals(git, current.name);
  git.out("branch", blockedBranch(current.name), commit);
  say(`The lead has your question about ${current.name}. Stop here and wait for the answer.`);
}

export function status(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  if (positionals.length > 1) throw new CliError("Name at most one item: `rickshaw status` or `rickshaw status GH-24`.");
  const { git, config } = open();
  const id = positionals.length === 0 ? null : parseId(positionals[0], idPrefix(config));
  const parts = id === null ? listVisibleParts(git, config) : listParts(git, id);
  if (id !== null) say(`${id} on ${itemBranch(git, id)}`);
  else say(`${activeParts(parts).length} of ${config.maxParts} part slot${config.maxParts === 1 ? "" : "s"} in use`);
  say(parts.length === 0 ? "No parts." : parts.map((one) => describePart(git, one)).join("\n"));
}

export async function wait(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { any: { type: "boolean" }, timeout: { type: "string", default: "60" } },
  });
  const minutes = Number(values.timeout);
  if (!(minutes > 0)) throw new CliError("--timeout is a number of minutes.");
  if (positionals.length > 1) throw new CliError("Name at most one item: `rickshaw wait` or `rickshaw wait GH-24`.");
  const { git, config } = open();
  const id = positionals.length === 0 ? null : parseId(positionals[0], idPrefix(config));
  const deadline = Date.now() + minutes * 60_000;

  for (;;) {
    const parts = id === null ? listVisibleParts(git, config) : listParts(git, id);
    if (parts.length === 0) throw new CliError(id === null ? "There are no parts to wait for." : `${id} has no parts to wait for.`);
    const open = parts.filter((one) => one.state !== "landed");
    const isBlocked = open.some((one) => one.state === "blocked");
    // Without an ID, the lead moves on with whatever is ready first.
    const isReady = values.any || id === null
      ? open.length === 0 || open.some((one) => one.state === "ready")
      : open.every((one) => one.state === "ready");
    const left = deadline - Date.now();
    if (isBlocked || isReady || left <= 0) {
      say(parts.map((one) => describePart(git, one)).join("\n"));
      if (isBlocked) return EXIT_BLOCKED;
      if (isReady) return 0;
      note(`Still running after ${minutes} minutes.`);
      return EXIT_TIMEOUT;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(2000, left)));
  }
}

/** Shows what the started workers are doing, until all of them have stopped. */
export async function watch(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  if (positionals.length > 1) throw new CliError("Name at most one item: `rickshaw watch` or `rickshaw watch GH-24`.");
  const { git, config } = open();
  const id = positionals.length === 0 ? null : parseId(positionals[0], idPrefix(config));
  const readParts = () => (id === null ? listVisibleParts(git, config) : listParts(git, id));
  if (readParts().length === 0) throw new CliError(id === null ? "There are no parts yet." : `${id} has no parts yet.`);
  const seen = new Map();
  for (;;) {
    // Asked before reading, so that the last lines of a worker that stops now are not missed.
    const parts = readParts();
    const runs = parts.filter((one) => one.state !== "landed").map((one) => ({ part: one, run: readRun(git, one.name) })).filter(({ run }) => run);
    for (const { part: one, run } of runs) {
      let log = seen.get(one.name);
      if (log?.started !== run.started) {
        log = { started: run.started, offset: 0, rest: "", decoder: new StringDecoder("utf8"), isNew: true };
        seen.set(one.name, log);
      }
      const lines = newLines(run.log, log);
      const shown = log.isNew ? lines.slice(-FIRST_LINES) : lines;
      // Two items can both have a p1.
      const label = id === null ? one.name : `p${one.number}`;
      if (log.isNew) say(`${label}  ${run.worker}, started ${new Date(run.started).toTimeString().slice(0, 8)}`);
      if (shown.length < lines.length) say(`${label}  (${lines.length - shown.length} earlier lines are in ${run.log})`);
      log.isNew = false;
      for (const line of shown) say(`${label}  ${line}`);
    }
    if (!runs.some(({ run }) => run.alive)) {
      // Asked again, because a worker may have stopped after the last look.
      const latest = readParts();
      say(`No started worker is running.\n${latest.length === 0 ? "No parts." : latest.map((one) => describePart(git, one)).join("\n")}`);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** The complete lines added to a log since the last look. */
function newLines(file, log) {
  let handle;
  try {
    handle = fs.openSync(file, "r");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  try {
    const bytes = Buffer.alloc(Math.max(0, fs.fstatSync(handle).size - log.offset));
    const count = fs.readSync(handle, bytes, 0, bytes.length, log.offset);
    log.offset += count;
    const lines = (log.rest + log.decoder.write(bytes.subarray(0, count))).split("\n");
    log.rest = lines.pop();
    return lines;
  } finally {
    fs.closeSync(handle);
  }
}

/** Ends the started worker of one part. Its worktree and its branch stay as they are. */
export async function stop(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const { git, config } = open();
  const found = typedPart(positionals[0], idPrefix(config));
  if (!found || positionals.length > 1) throw new CliError("Name one part: `rickshaw stop GH-24-p1`.");
  const { name } = found;
  requireLead(git);
  if (!git.branchCommit(name)) throw new CliError(`${name} does not exist.`);
  const run = await stopRun(git, name);
  if (!run) throw new CliError(`Rickshaw has started no worker for ${name}, so there is nothing to stop. If you started one in another tool, stop it there.`);
  const now = readRun(git, name) ?? run;
  if (!now.alive && !now.ended) throw new CliError(`Rickshaw lost the ${run.worker} worker of ${name}, because the process that watched it was ended. The worker itself may still be running. Look for it among the programs on this computer before you send the part back. Its log: ${run.log}`);
  if (!run.alive) throw new CliError(`The ${run.worker} worker of ${name} is not running any more, so there is nothing to stop: ${run.reason}.`);
  const worktree = git.worktreeOf(name);
  say(`The ${run.worker} worker of ${name} has stopped: ${now.reason}.${worktree ? ` Its commits and uncommitted changes are still in ${worktree}.` : ""}`);
  say(describePart(git, { name, ...readState(git, itemBranch(git, found.id), name) }));
  if (now.left.length > 0) throw new CliError(`These processes could not be ended: ${now.left.join(", ")}. If they are still running, end them yourself before you send the part back.`);
}

export async function sendBack(args) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { worker: { type: "string" } } });
  const [typed, file] = positionals;
  const { git, config } = open();
  const found = typedPart(typed, idPrefix(config));
  if (!found || !file) throw new CliError("Name the part and a file with the findings or the answer: `rickshaw return GH-24-p1 findings.md`.");
  const { name } = found;
  requireLead(git);
  if (!git.branchCommit(name)) throw new CliError(`${name} does not exist.`);
  const { state } = readState(git, itemBranch(git, found.id), name);
  if (state === "running" && readRun(git, name)) throw new CliError(`The worker of ${name} is still running. Wait for it, or stop it first: \`rickshaw stop ${name}\`.`);
  if (state !== "ready" && state !== "blocked") throw new CliError(`${name} is ${state}, so there is nothing to send back.`);
  let text;
  try {
    text = fs.readFileSync(path.resolve(file), "utf8");
  } catch (error) {
    throw new CliError(`Cannot read ${file}: ${error.message}`);
  }
  if (text.trim() === "") throw new CliError(`${file} is empty.`);

  // Before the signal is cleared, because this may refuse.
  const install = installOn(git, itemBranch(git, found.id), config);
  const worktree = git.worktreeOf(name);
  await untilStopped(git, name);
  if (values.worker) {
    if (!worktree) throw new CliError(`${name} has no worktree to start a worker in.`);
    findWorker(git, config, values.worker, listAllParts(git, config));
  }
  newRound(git, name);
  const prompt = returnPrompt({ part: found, itemFile: itemPath(config, found.id), worktree, install, text });
  handOver({ git, config }, name, values.worker, worktree, prompt);
}
