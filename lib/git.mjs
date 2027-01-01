import fs from "node:fs";
import path from "node:path";
import { CliError, run } from "./run.mjs";

/** A git repository, seen from one of its checkouts. */
export class Git {
  constructor(cwd) {
    this.cwd = cwd;
  }

  static open(cwd) {
    const top = run("git", ["rev-parse", "--show-toplevel"], { cwd, allowFail: true });
    // Git names the folder and the command that allows it.
    if (/safe\.directory/.test(top.err)) throw new CliError(top.err);
    if (!top.ok) throw new CliError("This is not inside a git repository.");
    return new Git(path.resolve(top.out));
  }

  run(args, options = {}) {
    return run("git", args, { cwd: this.cwd, ...options });
  }

  out(...args) {
    return this.run(args).out;
  }

  /** The first checkout of the repository, which the worktrees belong to. */
  mainCheckout() {
    return this.worktrees()[0].path;
  }

  /** The git folder that all worktrees share. */
  sharedDir() {
    return path.resolve(this.cwd, this.out("rev-parse", "--git-common-dir"));
  }

  currentBranch() {
    return this.out("branch", "--show-current");
  }

  isClean(cwd = this.cwd) {
    return run("git", ["status", "--porcelain"], { cwd }).out === "";
  }

  /** The commit a branch or ref points at, or null. */
  commit(ref) {
    const result = this.run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { allowFail: true });
    return result.ok ? result.out : null;
  }

  branchCommit(name) {
    return this.commit(`refs/heads/${name}`);
  }

  branches() {
    return lines(this.out("for-each-ref", "--format=%(refname:short)", "refs/heads"));
  }

  remoteBranches(remote = "origin") {
    const prefix = `refs/remotes/${remote}/`;
    return lines(this.out("for-each-ref", "--format=%(refname)", prefix)).map((ref) => ref.slice(prefix.length));
  }

  hasRemote(remote = "origin") {
    return lines(this.out("remote")).includes(remote);
  }

  isAncestor(ancestor, descendant) {
    return this.run(["merge-base", "--is-ancestor", ancestor, descendant], { allowFail: true }).ok;
  }

  mergeBase(a, b) {
    return this.out("merge-base", a, b);
  }

  /** Switches to a branch. If a file is in the way, even one that git ignores, it throws and the checkout stays on its branch. */
  switchTo(branch, { args = [branch], failure = `Could not switch to ${branch}` } = {}) {
    // By default git replaces files that it ignores, such as .env, without a word.
    const result = this.run(["switch", "-q", "--no-overwrite-ignore", ...args], { allowFail: true });
    if (result.ok) return;
    // Git also fails when the project's own post-checkout hook does, but then it has already switched.
    if (this.currentBranch() === branch) return void process.stderr.write(`This checkout is on ${branch}, but git reported a problem: ${result.err}\n`);
    throw new CliError(`${failure}: ${result.err}\nIf files are in the way, move them to a safe place. If \`git status\` is clean, run the same command again.`);
  }

  countCommits(from, to) {
    return Number(this.out("rev-list", "--count", `${from}..${to}`));
  }

  /** When a branch last moved, in milliseconds: a commit, an amended commit, or its creation. */
  branchMoved(name) {
    const ask = (...args) => this.out("log", "-1", "--no-show-signature", ...args, `refs/heads/${name}`, "--");
    // The project may have turned the reflog off. Then only the date of the commit is left.
    const seconds = /@\{(\d+)\}$/.exec(ask("-g", "--format=%gd", "--date=unix"))?.[1] ?? ask("--format=%ct");
    return Number(seconds) * 1000;
  }

  /** The uncommitted files in a checkout, new and deleted ones included. It takes no lock, so it is safe while a worker commits there. */
  uncommitted(cwd) {
    const { out } = this.run(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=all", "--no-renames"], { cwd });
    return out.split("\0").filter(Boolean).map((entry) => path.join(cwd, entry.slice(3)));
  }

  /** What is in a checkout and in no commit: `changes`, those in files that git was told not to look at (`hidden`), and what git `ignored`, where a folder ends with "/". Someone's own setting to hide untracked files does not matter here. */
  leftIn(cwd) {
    const { out } = this.run(["--no-optional-locks", "status", "--porcelain", "-z", "--untracked-files=normal", "--ignored=traditional", "--no-renames"], { cwd });
    const entries = out.split("\0").filter(Boolean);
    const isIgnored = (entry) => entry.startsWith("!! ");
    return { hidden: this.hiddenIn(cwd), changes: entries.filter((entry) => !isIgnored(entry)).map((entry) => entry.slice(3)), ignored: entries.filter(isIgnored).map((entry) => entry.slice(3)) };
  }

  /**
   * Files marked skip-worktree or assume-unchanged that differ from what git has. Those that are not there, as in a sparse
   * checkout, hold nothing to lose. Submodules are left out, because git never removes a worktree that has any.
   */
  hiddenIn(cwd) {
    const list = (...args) => this.run(["ls-files", ...args, "-z"], { cwd }).out.split("\0").filter(Boolean);
    const marked = new Set(list("-v").filter((entry) => /^(S|[a-z]) /.test(entry)).map((entry) => entry.slice(2)));
    if (marked.size === 0) return [];
    const changed = new Set();
    const files = [];
    for (const entry of list("-s")) {
      const [, mode, known, name] = /^(\d+) (\w+) \d\t([\s\S]*)$/.exec(entry);
      if (!marked.has(name) || mode === "160000") continue;
      const file = path.join(cwd, name);
      // A name that is not UTF-8 cannot be looked up from here, so it is not known to be safe.
      if (name.includes("\uFFFD")) {
        changed.add(name);
        continue;
      }
      let now;
      try {
        now = fs.lstatSync(file);
      } catch (error) {
        // ENOTDIR: a file has taken the place of its folder, and git shows that one.
        if (["ENOENT", "ENOTDIR"].includes(error.code)) continue;
        throw error;
      }
      if (now.isSymbolicLink()) {
        // Git keeps a link as the text of its target, with "/" on Windows too.
        const target = process.platform === "win32" ? fs.readlinkSync(file).replaceAll("\\", "/") : fs.readlinkSync(file);
        if (mode !== "120000" || this.run(["hash-object", "--stdin"], { cwd, input: target }).out !== known) changed.add(name);
      } else if (!now.isFile()) changed.add(name);
      else files.push({ name, known });
    }
    // As git would store the file, and as it is: one committed with Windows line endings is the same only as it is.
    let left = files;
    for (const filters of [[], ["--no-filters"]]) {
      const hashes = this.#hash(cwd, left.map(({ name }) => name), filters);
      left = left.filter(({ known }, n) => hashes[n] !== known);
    }
    for (const { name } of left) changed.add(name);
    return [...changed];
  }

  /** The hash of each file, or null for one that cannot be read. All in one process, unless a name or a file does not allow that. */
  #hash(cwd, names, options) {
    if (names.length === 0) return [];
    // The option reads one name per line, and takes a quote at the start as its own.
    if (!names.some((name) => /["\r\n]/.test(name))) {
      const all = this.run(["hash-object", ...options, "--stdin-paths"], { cwd, input: names.join("\n") + "\n", allowFail: true });
      if (all.ok) return lines(all.out);
    }
    return names.map((name) => {
      const one = this.run(["hash-object", ...options, "--", name], { cwd, allowFail: true });
      return one.ok ? one.out : null;
    });
  }

  message(ref) {
    return this.out("log", "-1", "--format=%B", ref).trim();
  }

  /** A file as committed on a ref, or null. */
  show(ref, file) {
    const result = this.run(["show", `${ref}:${file}`], { allowFail: true });
    return result.ok ? result.out : null;
  }

  worktrees() {
    return this.out("worktree", "list", "--porcelain")
      .split(/\r?\n\r?\n/)
      .filter(Boolean)
      .map((block) => {
        const entry = { path: null, branch: null };
        for (const line of lines(block)) {
          if (line.startsWith("worktree ")) entry.path = path.resolve(line.slice(9));
          if (line.startsWith("branch refs/heads/")) entry.branch = line.slice(18);
        }
        return entry;
      });
  }

  worktreeOf(branch) {
    return this.worktrees().find((tree) => tree.branch === branch)?.path ?? null;
  }
}

/** Gets the latest from origin. Without a connection, the commands work with what is here. Returns whether that is the latest. */
export function refresh(git) {
  if (!git.hasRemote()) return true;
  const result = git.run(["fetch", "--quiet", "origin"], { allowFail: true });
  if (!result.ok) process.stderr.write(`Could not reach origin, so this uses what was last fetched: ${result.err}\n`);
  return result.ok;
}

function lines(text) {
  return text.split(/\r?\n/).filter(Boolean);
}
