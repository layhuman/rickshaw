// Commands about whole items: `items`, `start`, `move` and `finish`.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { STATUSES, loadConfig, worktreesDir } from "./config.mjs";
import { Git } from "./git.mjs";
import { branchName, itemBranches, itemPath, newItemFile, parseId, parsePart, section } from "./items.mjs";
import { forgetRun, recordedParts } from "./launch.mjs";
import { itemBranch, listParts } from "./parts.mjs";
import { CliError, run } from "./run.mjs";
import { openTracker } from "./trackers/index.mjs";

const say = (text) => process.stdout.write(`${text}\n`);
const note = (text) => process.stderr.write(`${text}\n`);

/** What the commands work with. Tests pass their own tracker and pull request lookup. */
export function openProject(cwd = process.cwd()) {
  const git = Git.open(cwd);
  const config = loadConfig(git.cwd, git.mainCheckout());
  return { git, config, tracker: openTracker(config), mergedPullRequest: (branch) => mergedPullRequest(git, branch) };
}

/** The last commits of the branch's merged pull requests on GitHub. */
function mergedPullRequest(git, branch) {
  if (!git.hasRemote()) return [];
  const found = run("gh", ["pr", "list", "--head", branch, "--state", "merged", "--json", "headRefOid", "--jq", ".[].headRefOid"], { cwd: git.cwd });
  return found.out.split(/\r?\n/).filter(Boolean);
}

export function items(args, { tracker } = openProject()) {
  parseArgs({ args });
  const me = tracker.me();
  const all = tracker.list();
  const mine = all.filter((item) => ["Doing", "In Review"].includes(item.status) && item.assignees.includes(me));
  const next = all.filter((item) => item.status === "Todo" && (item.assignees.length === 0 || item.assignees.includes(me)));
  const show = (list) => (list.length === 0 ? "  none" : list.map((item) => `  ${item.id}  ${item.title}${item.status === "Todo" ? "" : ` (${item.status})`}`).join("\n"));
  say(`In progress, yours:\n${show(mine)}\n\nReady to start, highest priority first:\n${show(next)}`);
}

export function start(args, { git, config, tracker } = openProject()) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { resume: { type: "boolean" } } });
  const id = parseId(positionals[0]);
  if (!git.isClean()) throw new CliError("This checkout has uncommitted changes. Another session may be using it. Commit or move them first.");
  refresh(git);

  const me = tracker.me();
  const item = tracker.get(id);
  const others = item.assignees.filter((login) => login !== me);
  if (!item.open) throw new CliError(`${id} is closed.`);
  if (others.length > 0) throw new CliError(`${id} is assigned to ${others.join(", ")}. Ask them to hand it over first.`);

  if (values.resume) return resume(id, item, { git, config, tracker });

  if (item.status !== "Todo") {
    const hint = item.status === "Doing" ? ` Use \`rickshaw start ${id} --resume\` to continue it.` : "";
    throw new CliError(`${id} is ${item.status ?? "not on the board, or in a column without a meaning here"}. Only Todo items can be started.${hint}`);
  }
  const existing = [...new Set([...itemBranches(id, git.branches()), ...itemBranches(id, git.remoteBranches())])];
  if (existing.length > 0) throw new CliError(`${id} already has a branch: ${existing.join(", ")}.`);
  const main = config.mainBranch;
  if (!git.branchCommit(main)) throw new CliError(`There is no local branch "${main}".`);
  if (git.commit(`refs/remotes/origin/${main}`) && !git.isAncestor(`refs/remotes/origin/${main}`, main)) {
    throw new CliError(`"${main}" is behind origin. Update it first: git switch ${main} && git pull --ff-only`);
  }

  const unpushed = git.commit(`refs/remotes/origin/${main}`) ? git.countCommits(`refs/remotes/origin/${main}`, main) : 0;
  if (unpushed > 0) note(`"${main}" has ${unpushed} commit(s) that are not on origin. They will show up in this item's pull request unless they are pushed first.`);

  // The item is claimed only once the branch exists, and the branch goes away if the claim fails.
  const previous = git.currentBranch() || git.commit("HEAD");
  const branch = branchName(id, item.title);
  git.out("switch", "-q", "-c", branch, main);
  const file = itemPath(config, id);
  try {
    if (fs.existsSync(path.join(git.cwd, file))) throw new CliError(`${file} already exists on ${main}, so ${id} was worked on before.`);
    claim(id, me, tracker);
  } catch (error) {
    git.run(["switch", "-q", ...(git.branchCommit(previous) ? [] : ["--detach"]), previous], { allowFail: true });
    git.run(["branch", "-D", branch], { allowFail: true });
    throw error;
  }
  fs.mkdirSync(path.dirname(path.join(git.cwd, file)), { recursive: true });
  fs.writeFileSync(path.join(git.cwd, file), newItemFile(item));
  say(`${id} is yours, on ${branch}.\nFill in ${file} and commit it: scope, acceptance checks, and the plan.`);
}

/** Two people can assign themselves at the same moment, so look again afterwards. */
function claim(id, me, tracker) {
  tracker.claim(id);
  const rivals = tracker.get(id).assignees.filter((login) => login !== me);
  if (rivals.length > 0) {
    tracker.release(id);
    throw new CliError(`${rivals.join(", ")} claimed ${id} at the same moment. Agree who takes it.`);
  }
  try {
    tracker.setStatus(id, "Doing");
  } catch (error) {
    tracker.release(id);
    throw error;
  }
}

function resume(id, item, { git, config, tracker }) {
  if (!["Doing", "In Review"].includes(item.status)) throw new CliError(`${id} is ${item.status}, not in progress.`);
  const local = itemBranches(id, git.branches());
  const remote = itemBranches(id, git.remoteBranches());
  if (local.length > 0) git.out("switch", "-q", itemBranch(git, id));
  else if (remote.length === 1) git.out("switch", "-q", "--track", `origin/${remote[0]}`);
  else throw new CliError(`${id} is in progress, but its branch is not here or on origin. Whoever has it must push it.`);
  if (item.assignees.length === 0) tracker.claim(id);
  say(`Continuing ${id} on ${git.currentBranch()}. Read ${itemPath(config, id)} first.`);
}

export function move(args, { tracker } = openProject()) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const id = parseId(positionals[0]);
  const wanted = positionals.slice(1).join(" ");
  const status = STATUSES.find((name) => name.toLowerCase() === wanted.toLowerCase());
  if (!status) throw new CliError(`"${wanted}" is not a status. Use one of: ${STATUSES.join(", ")}.`);
  tracker.setStatus(id, status);
  say(`${id} is now ${status}.`);
}

export function finish(args, { git, config, tracker, mergedPullRequest } = openProject()) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { "delete-remote": { type: "boolean" } } });
  const id = parseId(positionals[0]);
  refresh(git);

  const branch = itemBranch(git, id);
  const tip = git.branchCommit(branch);
  const file = itemPath(config, id);
  if (section(git.show(branch, file) ?? "", "Outcome") === "") throw new CliError(`${file} has no committed Outcome.`);
  const mains = [config.mainBranch, `refs/remotes/origin/${config.mainBranch}`].filter((ref) => git.commit(ref));
  // A squash merge leaves no trace of the branch in main's history, so GitHub is asked as well.
  const merged = mains.some((main) => git.isAncestor(tip, main)) || mergedPullRequest(branch).includes(tip);
  if (!merged) throw new CliError(`${branch} is not merged, or has commits that were not part of the merge.`);

  const parts = listParts(git, id);
  const own = [branch, ...parts.map((part) => part.name)];
  for (const part of parts) {
    if (!git.isAncestor(part.name, branch)) throw new CliError(`${part.name} has work that is not in ${branch}.`);
  }
  // A part's branch may have been deleted by hand, which leaves its signals and its log behind.
  const isOurs = (name) => parsePart(name)?.id === id;
  const signals = git.branches().filter((name) => /^(ready|blocked)\//.test(name) && isOurs(name.slice(name.indexOf("/") + 1)));
  for (const name of signals) {
    // A question is an empty commit of its own, on top of the work.
    const work = name.startsWith("blocked/") ? `${name}^` : name;
    if (!git.isAncestor(work, branch)) throw new CliError(`${name} has work that is not in ${branch}.`);
  }
  const trees = git.worktrees().filter((tree) => own.includes(tree.branch));
  for (const tree of trees) {
    // The checkout we are in is only switched to the main branch, and that keeps changes.
    if (tree.path !== git.cwd && !git.isClean(tree.path)) throw new CliError(`${tree.path} has uncommitted changes.`);
  }

  const remote = git.commit(`refs/remotes/origin/${branch}`);
  if (values["delete-remote"] && remote && remote !== tip) throw new CliError(`${branch} on origin has other commits than the branch here. Look at them before deleting it.`);

  if (trees.some((tree) => tree.path === git.cwd)) {
    const moved = git.run(["switch", "-q", config.mainBranch], { allowFail: true });
    if (!moved.ok) throw new CliError(`Could not switch to ${config.mainBranch}, so nothing was cleaned up: ${moved.err}`);
  }
  tracker.setStatus(id, "Merged");

  // Worktrees made by another tool are left for that tool to remove.
  const ours = worktreesDir(config, git.mainCheckout());
  const kept = [];
  for (const tree of trees) {
    if (tree.path === git.cwd) continue;
    if (path.dirname(tree.path) === ours) git.out("worktree", "remove", tree.path);
    else kept.push(tree);
  }
  if (fs.existsSync(ours) && fs.readdirSync(ours).length === 0) fs.rmdirSync(ours);
  for (const name of [...signals, ...own]) {
    if (git.branchCommit(name) && !kept.some((tree) => tree.branch === name)) git.out("branch", "-D", name);
  }
  for (const name of recordedParts(git).filter(isOurs)) forgetRun(git, name);
  if (remote && values["delete-remote"]) {
    // The lease makes git refuse if someone pushed to the branch after we looked.
    const push = git.run(["push", "--quiet", `--force-with-lease=${branch}:${tip}`, "origin", `:${branch}`], { allowFail: true });
    if (!push.ok) note(`${branch} could not be deleted on origin: ${push.err}`);
  } else if (remote) {
    note(`${branch} is still on origin. To delete it: git push origin --delete ${branch}`);
  }
  say(`${id} is merged and cleaned up.`);
  for (const tree of kept) note(`Kept ${tree.branch}: it is checked out in ${tree.path}. Remove that worktree in the tool that made it, then delete the branch.`);
}

function refresh(git) {
  if (!git.hasRemote()) return;
  const result = git.run(["fetch", "--quiet", "origin"], { allowFail: true });
  if (!result.ok) note(`Could not reach origin, so this uses what was last fetched: ${result.err}`);
}
