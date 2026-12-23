// The parts of an item. Everything here is read from git; nothing is stored.
//   <ID>-p<n>            the worker's branch
//   ready/<ID>-p<n>      the worker's finished commit
//   blocked/<ID>-p<n>    an empty commit whose message is the worker's question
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
    .map(parsePart)
    .filter((part) => part?.id === id)
    .sort((a, b) => a.number - b.number)
    .map((part) => ({ ...part, ...readState(git, branch, part.name) }));
}

/**
 * The parts of every item that has a branch here, for the limits. `isLeftOver` marks those that only look as if they
 * were under way: `finish` keeps branches that another tool has checked out, and removes their signals. So the item's
 * Outcome is on the main branch, and the part has no signal and no running worker.
 * An item with two branches must not stop the work on others, so landing in either of them is enough.
 */
export function listAllParts(git, config) {
  const names = git.branches();
  const mains = [config.mainBranch, `refs/remotes/origin/${config.mainBranch}`].filter((ref) => git.commit(ref));
  const isFinished = (id) => mains.some((main) => section(git.show(main, itemPath(config, id)) ?? "", "Outcome") !== "");
  return names
    .map(parsePart)
    .filter(Boolean)
    .flatMap((part) => {
      const states = itemBranches(part.id, names).map((branch) => readState(git, branch, part.name));
      return states.length === 0 ? [] : [{ ...part, ...(states.find(({ state }) => state === "landed") ?? states[0]) }];
    })
    .map((part) => ({ ...part, isLeftOver: part.state === "running" && !part.run && isFinished(part.id) }))
    .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }) || a.number - b.number);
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
