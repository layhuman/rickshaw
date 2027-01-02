// The parts of an item. Everything here is read from git; nothing is stored.
//   <ID>-p<n>            the worker's branch
//   ready/<ID>-p<n>      the worker's finished commit
//   blocked/<ID>-p<n>    an empty commit whose message is the worker's question
import fs from "node:fs";
import path from "node:path";
import { idPrefix } from "./config.mjs";
import { itemBranches, itemPath, parsePart, section } from "./items.mjs";
import { forgetRun, readRun } from "./launch.mjs";
import { CliError } from "./run.mjs";

export const readyBranch = (part) => `ready/${part}`;
export const blockedBranch = (part) => `blocked/${part}`;

/** The one branch of the item itself. */
export function itemBranch(git, id) {
  const found = itemBranches(id, git.branches());
  if (found.length === 1) return found[0];
  if (found.length === 0) throw new CliError(`${id} has no branch here. Run \`rickshaw start ${id}\` first.`);
  throw new CliError(`${id} has more than one branch: ${found.join(", ")}. Keep one.`);
}

/** Every part of an item, lowest number first, with its state: running, ready, blocked or landed. */
export function listParts(git, id) {
  const branch = itemBranch(git, id);
  return git
    .branches()
    .map((name) => parsePart(name, id.split("-")[0]))
    .filter((part) => part?.id === id)
    .sort((a, b) => a.number - b.number)
    .map((part) => ({ ...part, ...readState(git, branch, part.name) }));
}

/**
 * The parts of every item that has a branch here, for the limits, `status`, `wait` and `watch`. `isLeftOver` marks those that only
 * look as if they were under way: `finish` keeps branches that another tool has checked out, and removes their signals. So the item's
 * Outcome is on the main branch, and the part has no signal and no running worker.
 * An item with two branches must not stop the work on others, so landing in either of them is enough.
 */
export function listAllParts(git, config) {
  const names = git.branches();
  const mains = [config.mainBranch, `refs/remotes/origin/${config.mainBranch}`].filter((ref) => git.commit(ref));
  const isFinished = (id) => mains.some((main) => section(git.show(main, itemPath(config, id)) ?? "", "Outcome") !== "");
  return names
    .map((name) => parsePart(name, idPrefix(config)))
    .filter(Boolean)
    .flatMap((part) => {
      const states = itemBranches(part.id, names).map((branch) => readState(git, branch, part.name));
      return states.length === 0 ? [] : [{ ...part, ...(states.find(({ state }) => state === "landed") ?? states[0]) }];
    })
    .map((part) => ({ ...part, isLeftOver: part.state === "running" && !part.run && isFinished(part.id) }))
    .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }) || a.number - b.number);
}

/** The parts that `status`, `wait` and `watch` show when no item is named: those of all items, without the leftovers. */
export function listVisibleParts(git, config) {
  return listAllParts(git, config).filter((one) => !one.isLeftOver);
}

/** The parts that take a slot under `maxParts`. The leftovers of the named item still count for it. */
export function activeParts(parts, id = null) {
  return parts.filter((one) => one.state !== "landed" && (one.id === id || !one.isLeftOver));
}

export function readState(git, branch, name) {
  const signal = readSignal(git, branch, name);
  if (signal) return signal;
  const run = readRun(git, name);
  if (!run || run.alive) return { state: "running", run };
  // The worker may have signalled and ended after the first look. It signals before it ends, so a second look is certain.
  return readSignal(git, branch, name) ?? { state: "blocked", question: `The ${run.worker} worker stopped without a signal: ${run.reason}. Its log: ${run.log}` };
}

/** What the worker, or the lead by merging, has said about a part. Null if there is no signal. */
function readSignal(git, branch, name) {
  const blocked = git.branchCommit(blockedBranch(name));
  if (blocked) return { state: "blocked", question: git.message(blocked).split("\n").slice(2).join("\n").trim() };
  const ready = git.branchCommit(readyBranch(name));
  return ready ? { state: git.isAncestor(ready, branch) ? "landed" : "ready", commit: ready } : null;
}

export function clearSignals(git, name) {
  for (const branch of [readyBranch(name), blockedBranch(name)]) {
    if (git.branchCommit(branch)) git.out("branch", "-D", branch);
  }
}

const MOST_LINES = 20;
const LONGEST_LINE = 200;

/** Lines of a check's output, few and short enough to show and to keep. */
export function shorten(lines) {
  const shown = lines.slice(0, MOST_LINES).map((line) => (line.length > LONGEST_LINE ? `${line.slice(0, LONGEST_LINE)}...` : line));
  return lines.length > MOST_LINES ? [...shown, `(and ${lines.length - MOST_LINES} more)`] : shown;
}

export const indent = (lines) => lines.map((line) => `    ${line}`).join("\n");

/** What `done` found about skipped checks. Git deletes a branch's description together with the branch, so it ends with the signal. */
const skippedKey = (name) => `branch.${readyBranch(name)}.description`;

export async function setSkipped(git, name, lines) {
  if (lines.length === 0 && readSkipped(git, name).length === 0) return;
  const change = lines.length > 0 ? ["--replace-all", skippedKey(name), shorten(lines).join("\n")] : ["--unset-all", skippedKey(name)];
  for (let left = 5; ; left -= 1) {
    try {
      return void git.out("config", "--local", ...change);
    } catch (error) {
      // All worktrees share this file, and git does not wait while another worker's git writes to it.
      if (left === 0 || !/could not lock/.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

function readSkipped(git, name) {
  const { ok, out } = git.run(["config", "--local", "--get", skippedKey(name)], { allowFail: true });
  return ok && out !== "" ? out.split("\n") : [];
}

/** Ends a round: the part counts as running again, with no worker started for it yet. */
export function newRound(git, name) {
  // In this order, because a run that is over and has no signal means that the worker stopped without one, and another process may look in between.
  forgetRun(git, name);
  clearSignals(git, name);
}

/** One line about a part. For a worker that Rickshaw did not start, it looks into the worktree, so do not call it in a loop. */
export function describePart(git, part) {
  if (part.state === "blocked") return `${part.name}  blocked: ${part.question}`;
  if (part.state === "running") return `${part.name}  running (${part.run ? `${part.run.worker}, since ${part.run.started}; log: ${part.run.log}` : `not started by Rickshaw; ${lastChange(git, part.name)}`})`;
  const line = `${part.name}  ${part.state} at ${part.commit.slice(0, 7)}`;
  const skipped = part.state === "ready" ? readSkipped(git, part.name) : [];
  return skipped.length === 0 ? line : `${line}, but some checks were skipped in its worktree. Run them yourself:\n${indent(skipped)}`;
}

/** What is known about a worker that Rickshaw cannot see. It may think for a long time without a change, so this never says that it has stopped. */
function lastChange(git, name) {
  // Whatever is wrong with one part must not hide what the others say.
  let moved;
  try {
    moved = git.branchMoved(name);
  } catch {
    return "its branch cannot be read";
  }
  const worktree = git.worktreeOf(name);
  // The worker may be in the middle of a rebase, so this does not say that there is no worktree.
  if (!worktree) return `no worktree has its branch checked out, and the branch last changed ${ago(moved)}`;
  if (!fs.existsSync(worktree)) return `its worktree is gone: ${worktree}`;
  try {
    // Without its .git file, git would answer for a repository around it.
    fs.accessSync(path.join(worktree, ".git"));
    return `last change ${ago(git.uncommitted(worktree).reduce((newest, file) => Math.max(newest, changedAt(file)), moved))}`;
  } catch {
    return `its worktree cannot be read: ${worktree}`;
  }
}

/** When a file was changed. For a deleted one, when the nearest folder that is left was. 0 if it has a date in the future, which says nothing, or cannot be looked at. */
function changedAt(file) {
  let time;
  try {
    time = fs.lstatSync(file).mtimeMs;
  } catch (error) {
    // ENOTDIR: a file has taken the place of its folder.
    return ["ENOENT", "ENOTDIR"].includes(error.code) ? changedAt(path.dirname(file)) : 0;
  }
  return time > Date.now() + 60_000 ? 0 : time;
}

export function ago(time) {
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return "less than a minute ago";
  if (minutes < 120) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} hours ago` : `${Math.floor(hours / 24)} days ago`;
}
