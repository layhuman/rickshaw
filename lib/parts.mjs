// The parts of an item. Everything here is read from git; nothing is stored.
//   <ID>-p<n>            the worker's branch
//   ready/<ID>-p<n>      the worker's finished commit
//   blocked/<ID>-p<n>    an empty commit whose message is the worker's question
import { itemBranches, parsePart } from "./items.mjs";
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
    .map(parsePart)
    .filter((part) => part?.id === id)
    .sort((a, b) => a.number - b.number)
    .map((part) => ({ ...part, ...readState(git, branch, part.name) }));
}

export function readState(git, branch, name) {
  const blocked = git.branchCommit(blockedBranch(name));
  if (blocked) return { state: "blocked", question: git.message(blocked).split("\n").slice(2).join("\n").trim() };
  const ready = git.branchCommit(readyBranch(name));
  if (!ready) {
    const run = readRun(git, name);
    if (run && !run.alive) return { state: "blocked", question: `The ${run.worker} worker stopped without a signal: ${run.reason}. Its log: ${run.log}` };
    return { state: "running", run };
  }
  return { state: git.isAncestor(ready, branch) ? "landed" : "ready", commit: ready };
}

export function clearSignals(git, name) {
  for (const branch of [readyBranch(name), blockedBranch(name)]) {
    if (git.branchCommit(branch)) git.out("branch", "-D", branch);
  }
}

/** Ends a round: the part counts as running again, with no worker started for it yet. */
export function newRound(git, name) {
  clearSignals(git, name);
  forgetRun(git, name);
}

export function describePart(part) {
  if (part.state === "blocked") return `${part.name}  blocked: ${part.question}`;
  if (part.state === "running") return `${part.name}  running${part.run ? ` (${part.run.worker}, since ${part.run.started}; log: ${part.run.log})` : ""}`;
  return `${part.name}  ${part.state} at ${part.commit.slice(0, 7)}`;
}
