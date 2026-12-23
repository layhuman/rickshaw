// Experiments: `rickshaw try`. Each is a branch `try/<name>` with a worktree, and belongs to no
// item until `rickshaw start <ID> --from <name>` continues an item from it.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig, worktreesDir } from "./config.mjs";
import { Git, refresh } from "./git.mjs";
import { slugOf } from "./items.mjs";
import { CliError, runProjectCommand } from "./run.mjs";

const PREFIX = "try/";

// Without a result: what a command returns becomes its exit code.
const say = (text) => void process.stdout.write(`${text}\n`);

/** Accepts `pdf-reader`, `try/pdf-reader` and "PDF reader". */
function branchOf(name) {
  const slug = slugOf(name.replace(/^try\//, ""));
  if (slug === "") throw new CliError(`"${name}" cannot be used as a name. Use letters and digits, such as pdf-reader.`);
  return `${PREFIX}${slug}`;
}

export function experiment(args) {
  const { positionals } = parseArgs({ args, allowPositionals: true });
  const git = Git.open(process.cwd());
  const config = loadConfig(git.cwd, git.mainCheckout());
  refresh(git);
  if (positionals.length === 0) return list(git);

  const branch = branchOf(positionals.join(" "));
  const existing = git.worktreeOf(branch);
  if (existing) return say(`${branch} is in ${existing}`);

  const worktree = path.join(worktreesDir(config, git.mainCheckout()), branch.replace("/", "-"));
  if (fs.existsSync(worktree)) throw new CliError(`${worktree} already exists.`);
  const remote = `refs/remotes/origin/${branch}`;
  const isNew = !git.branchCommit(branch) && !git.commit(remote);
  fs.mkdirSync(path.dirname(worktree), { recursive: true });
  if (git.branchCommit(branch)) {
    git.out("worktree", "add", "-q", worktree, branch);
  } else if (!isNew) {
    git.out("worktree", "add", "-q", "--track", "-b", branch, worktree, `origin/${branch}`);
  } else {
    const main = [`refs/remotes/origin/${config.mainBranch}`, config.mainBranch].find((ref) => git.commit(ref));
    if (!main) throw new CliError(`There is no branch "${config.mainBranch}".`);
    git.out("worktree", "add", "-q", "--no-track", "-b", branch, worktree, main);
  }
  if (config.install && !runProjectCommand(config.install, worktree)) {
    throw new CliError(`${worktree} was created, but \`${config.install}\` failed in it.`);
  }
  say(`${isNew ? "Started" : "Continuing"} ${branch} in ${worktree}
Work there. Never merge this branch into ${config.mainBranch}. To make it real work, start an item from it: rickshaw start <ID> --from ${branch.slice(PREFIX.length)}`);
}

function list(git) {
  const found = new Map();
  for (const [place, prefix] of [["here", "refs/heads/"], ["on origin", "refs/remotes/origin/"]]) {
    for (const line of git.out("for-each-ref", "--format=%(refname)%09%(committerdate:relative)", `${prefix}${PREFIX}`).split(/\r?\n/).filter(Boolean)) {
      const [ref, age] = line.split("\t");
      const name = ref.slice(prefix.length + PREFIX.length);
      const entry = found.get(name) ?? { age, places: [] };
      entry.places.push(place);
      found.set(name, entry);
    }
  }
  if (found.size === 0) return say("No experiments. Start one with `rickshaw try <name>`.");
  for (const [name, { age, places }] of found) say(`${name}  last commit ${age}, ${places.join(" and ")}`);
}

/** The experiment an item is to continue from: { branch, commit }. Refuses if some of its work would be left out. */
export function sourceOf(git, name, main) {
  const branch = branchOf(name);
  const local = git.branchCommit(branch);
  const remote = git.commit(`refs/remotes/origin/${branch}`);
  if (!local && !remote) throw new CliError(`There is no experiment "${branch}" here or on origin. \`rickshaw try\` lists them.`);
  const worktree = git.worktreeOf(branch);
  if (worktree && !git.isClean(worktree)) throw new CliError(`${worktree} has uncommitted changes, which the item would not get. Commit or remove them first.`);
  if (local && remote && !git.isAncestor(remote, local)) throw new CliError(`${branch} on origin has commits that are not here. Pull them into ${branch} first.`);
  const commit = local ?? remote;
  if (git.isAncestor(commit, main)) throw new CliError(`${branch} has no commits of its own, so there is nothing to continue from.`);
  return { branch, commit };
}

/** The experiment named in an item file, or null. */
export function experimentIn(file) {
  const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(file)?.[1] ?? "";
  return /^from: (try\/[a-z0-9-]+)\s*$/m.exec(header)?.[1] ?? null;
}
