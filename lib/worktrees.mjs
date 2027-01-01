// The worktrees that Rickshaw makes: one for each part, for each experiment, and for each further item.
import fs from "node:fs";
import path from "node:path";
import { CONFIG_FILE, idPrefix, installFrom, worktreesDir } from "./config.mjs";
import { CliError, runProjectCommand } from "./run.mjs";

/** The real path, so that a link or a short Windows name does not hide that two folders are the same. */
function real(folder) {
  try {
    return fs.realpathSync.native(folder);
  } catch {
    return path.resolve(folder);
  }
}

export const isSameFolder = (a, b) => real(a) === real(b);

/** Whether a checkout is in the folder for worktrees. */
export function isOurs(git, config, folder) {
  const main = git.mainCheckout();
  return !isSameFolder(folder, main) && isSameFolder(path.dirname(folder), worktreesDir(config, main));
}

/** Whether a worktree that git still lists is not there any more. For a submodule, git names its git folder, which has a HEAD and no .git. */
export const isGone = (folder) => ![".git", "HEAD"].some((name) => fs.existsSync(path.join(folder, name)));

/** Whether this checkout belongs to an item, a part or an experiment already, so that `start` must leave it alone. */
export function isTaken(git, config) {
  return new RegExp(`^${idPrefix(config)}-[1-9]\\d*-`).test(git.currentBranch()) || isOurs(git, config, git.cwd);
}

/** Where an item gets its worktree. Only the ID, because paths must stay short on Windows. */
export const itemFolder = (git, config, id) => path.join(worktreesDir(config, git.mainCheckout()), id);

export const pruneAdvice = (folder) => `${folder} is not there, but git still lists it. If it was deleted, run this, and then the same command again:\n  git worktree prune`;

/** Whether two paths are ordinary files with the same content. If it cannot tell, they are not. */
function isSameFile(a, b) {
  try {
    const [one, other] = [fs.lstatSync(a), fs.lstatSync(b)];
    return one.isFile() && other.isFile() && one.size === other.size && fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

/** The ignored files and folders of a worktree that would be lost with it: all but exact copies of files in the main checkout. */
export function onlyIn(git, folder, ignored) {
  const main = git.mainCheckout();
  return ignored.filter((name) => name.endsWith("/") || !isSameFile(path.join(folder, name), path.join(main, name)));
}

/** Gives an item its own worktree, on a branch that is here, or on a new one that starts `from` somewhere. */
export function addItemFolder(git, config, id, branch, from, { track = false } = {}) {
  const folder = itemFolder(git, config, id);
  if (git.worktrees().some((tree) => isSameFolder(tree.path, folder)) && isGone(folder)) throw new CliError(`${pruneAdvice(folder)}\nNothing was changed.`);
  if (fs.existsSync(folder)) throw new CliError(`${folder} already exists, so ${id} cannot get its worktree there. Nothing was changed. See what it holds, and whether a rebase is under way in it, before you move or delete it.`);
  fs.mkdirSync(path.dirname(folder), { recursive: true });
  const isNew = from !== undefined && !git.branchCommit(branch);
  const args = from === undefined ? [folder, branch] : [track ? "--track" : "--no-track", "-b", branch, folder, from];
  const added = git.run(["worktree", "add", "-q", ...args], { allowFail: true });
  if (added.ok) return folder;
  // Git also fails when the project's own post-checkout hook does, but then the worktree is there.
  if (git.worktrees().some((tree) => tree.branch === branch && isSameFolder(tree.path, folder)) && !isGone(folder)) {
    process.stderr.write(`${folder} is on ${branch}, but git reported a problem: ${added.err}\n`);
    return folder;
  }
  // Another session may have made the branch in the meantime, with commits of its own.
  if (isNew && git.branchCommit(branch) === git.commit(from)) git.run(["branch", "-D", branch], { allowFail: true });
  throw new CliError(`${id} could not get a worktree, so nothing was changed: ${added.err}`);
}

/** Takes back a worktree that was just made, and its branch if that is new too. Without force, so that git refuses if something was put there meanwhile. */
export function removeItemFolder(git, id, folder, newBranch) {
  const removed = git.run(["worktree", "remove", folder], { allowFail: true });
  if (removed.ok && newBranch) git.run(["branch", "-D", newBranch], { allowFail: true });
  if (!removed.ok) process.stderr.write(`${id} was not started or continued, but its new worktree is still there, because git could not remove it: ${removed.err}\nLook at what is in it, then run:\n  git worktree remove --force "${folder}"${newBranch ? `\n  git branch -D ${newBranch}` : ""}\n`);
}

/** The project's install command as a branch or commit has it. Another item's checkout may have a different one. */
export function installOn(git, ref, config) {
  const settings = git.show(ref, CONFIG_FILE);
  return settings === null ? config.install : installFrom(settings);
}

/** Runs the install command in an item's new worktree. By now the item is claimed, so nothing is undone if it fails. */
export function prepare(id, folder, install) {
  if (install && !runProjectCommand(install, folder)) {
    throw new CliError(`${id} is yours, and its worktree is ${folder}, but \`${install}\` failed in it. Nothing was undone. Solve that, and run this in ${folder}:\n  ${install}`);
  }
}
