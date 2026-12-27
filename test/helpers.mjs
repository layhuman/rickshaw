import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newItemFile } from "../lib/items.mjs";

const BIN = fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url));

export const SETTINGS = {
  verify: "node check.mjs {base}",
  tracker: { type: "github-projects", owner: "acme", repo: "acme/shop", project: 1 },
};

// Tests must never use the developer's own access to a tracker, not even by mistake.
for (const name of Object.keys(process.env)) if (/^YOUTRACK_/i.test(name)) delete process.env[name];

// The tests may themselves run in an agent session, or in a worker.
for (const name of ["CLAUDE_CODE_SESSION_ID", "RICKSHAW_RUN"]) delete process.env[name];

// Keeps the developer's own git settings (signing, hooks, default branch) out of the tests.
const ENV = {
  ...process.env,
  PATH: process.env.PATH,
  // No test looks for a real release, or writes to the developer's own cache.
  RICKSHAW_NO_UPDATE_CHECK: "1",
  // A file that does not exist. Git for Windows cannot read the null device.
  GIT_CONFIG_GLOBAL: path.join(os.tmpdir(), "rickshaw-no-git-config"),
  GIT_CONFIG_NOSYSTEM: "1",
  // Housekeeping that git starts after a commit or a fetch: one more process each time, and slow on Windows.
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "maintenance.auto",
  GIT_CONFIG_VALUE_0: "false",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};
Object.assign(process.env, ENV);

// One prepared repository for each settings a test file uses. A copy is much cheaper than git init, add and commit, above all on Windows.
const prepared = new Map();
process.on("exit", () => {
  for (const dir of prepared.values()) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

function prepare(settings) {
  const key = JSON.stringify({ ...SETTINGS, ...settings }, null, 2);
  if (!prepared.has(key)) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "rickshaw-prepared-"));
    prepared.set(key, root);
    git(root, "init", "-q", "-b", "main");
    write(root, ".rickshaw/project.json", key);
    write(root, "check.mjs", 'import fs from "node:fs";\nprocess.exit(fs.existsSync("broken") ? 1 : 0);\n');
    commit(root, "start");
  }
  return prepared.get(key);
}

/**
 * Removes a folder. On Windows, a process that is just ending can still hold it for a moment. rmSync then fails at once,
 * whatever its maxRetries says. This one tries again, for about 5 seconds.
 */
export const remove = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 });

/** A temporary project: a git repository with settings and a check that fails when `broken` exists. */
export function project(t, settings = {}) {
  // "native" also expands short Windows names such as RUNNER~1, as git does.
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "rickshaw-")));
  const root = path.join(base, "shop");
  t.after(async () => {
    await untilWorkersEnded(root);
    await remove(base);
  });
  fs.cpSync(prepare(settings), root, { recursive: true });
  return root;
}

/**
 * A command such as `wait` returns when a worker signals, and the worker ends a moment later. Until then, Windows does
 * not let anyone remove its folder. After the time given, the caller goes on, and removing the folder says what is wrong.
 */
export async function untilWorkersEnded(root, seconds = 20) {
  const dir = path.join(root, ".git/rickshaw");
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => /^[^.]+\.json$/.test(file)) : [];
  const deadline = Date.now() + seconds * 1000;
  for (const file of files) {
    const pid = await workerIn(path.join(dir, file));
    while (pid && isRunning(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** The number of the process in a worker's state file, or null. A worker that ends rewrites the file, so half of it may be there: then look again. */
async function workerIn(file) {
  for (let left = 20; left > 0; left -= 1) {
    try {
      const { pid } = JSON.parse(fs.readFileSync(file, "utf8"));
      // Some tests name themselves as the worker.
      return pid === process.pid ? null : pid;
    } catch (error) {
      if (error.code === "ENOENT") return null;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  // Damaged on purpose by a test.
  return null;
}

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

export function write(root, file, text) {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
}

export function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: ENV });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

export function commit(cwd, message) {
  git(cwd, "add", "-A");
  git(cwd, "commit", "-q", "-m", message);
}

export const rickshaw = (cwd, ...args) => rickshawWith({}, cwd, ...args);

/** Runs a command with more in its environment. */
export function rickshawWith(env, cwd, ...args) {
  const result = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", env: { ...ENV, ...env } });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

/** Puts an ignored file in the way of a command that switches branches, and checks that the command refuses, changes nothing, and works once the file is moved. */
export function keepsIgnoredFile(root, tracker, command) {
  const file = path.join(root, "secret.env");
  fs.appendFileSync(path.join(root, ".git/info/exclude"), "secret.env\nkept.env\n");
  for (const name of ["secret.env", "kept.env"]) write(root, name, "mine");
  const state = () => [git(root, "for-each-ref", "refs/heads"), git(root, "branch", "--show-current"), git(root, "status", "--porcelain", "--ignored"), git(root, "worktree", "list"), tracker.list()];
  const before = state();
  assert.throws(command, /secret\.env[\s\S]*move them to a safe place/);
  assert.deepEqual(state(), before);
  assert.equal(fs.readFileSync(file, "utf8"), "mine");
  fs.renameSync(file, path.join(root, "..", "safe.env"));
  command();
  assert.equal(fs.readFileSync(path.join(root, "kept.env"), "utf8"), "mine");
}

/** A pretend agent tool on the PATH: `source` is the body of a script that gets its prompt in `prompt`. */
export function fakeTool(t, name, source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rickshaw-bin-"));
  const script = path.join(dir, `${name}.mjs`);
  const lead = `#!/usr/bin/env node
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const prompt = fs.readFileSync(0, "utf8");
const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
const rickshaw = (...args) => execFileSync(process.execPath, [${JSON.stringify(BIN)}, ...args], { encoding: "utf8" });
`;
  fs.writeFileSync(script, lead + source);
  if (process.platform === "win32") fs.writeFileSync(path.join(dir, `${name}.cmd`), `@"${process.execPath}" "${script}" %*\r\n`);
  else {
    fs.chmodSync(script, 0o755);
    fs.symlinkSync(script, path.join(dir, name));
  }
  const before = ENV.PATH;
  ENV.PATH = `${dir}${path.delimiter}${before}`;
  t.after(async () => {
    ENV.PATH = before;
    await remove(dir);
  });
}

/** Starts a command and resolves when it ends. A function as the last argument hears the output so far. */
export function rickshawLater(cwd, ...args) {
  const listen = typeof args.at(-1) === "function" ? args.pop() : () => {};
  const child = spawn(process.execPath, [BIN, ...args], { cwd, env: ENV });
  let out = "";
  child.stdout.on("data", (chunk) => {
    out += chunk;
    listen(out);
  });
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
}

export const ITEM = "docs/items/GH-24.md";

/** A project whose item GH-24 is planned with four parts. */
export function planned(t, settings) {
  const root = project(t, settings);
  git(root, "switch", "-q", "-c", "GH-24-link");
  const brief = [1, 2, 3, 4].map((n) => `### Part ${n}: thing ${n}\nDo it.\n`).join("\n");
  const file = newItemFile({ id: "GH-24", title: "Link", url: "u", body: "Broken." })
    .replace("## Acceptance checks\n", "## Acceptance checks\n\n- It works.\n")
    .replace("## Plan\n", `## Plan\n\n${brief}`);
  write(root, ITEM, file);
  commit(root, "plan");
  return root;
}

/** Plans a second item, GH-25, on a branch of its own. The checkout stays on its branch. */
export function planSecond(root) {
  const text = fs.readFileSync(path.join(root, ITEM), "utf8").replaceAll("GH-24", "GH-25");
  git(root, "switch", "-q", "-c", "GH-25-image");
  write(root, "docs/items/GH-25.md", text);
  commit(root, "plan the second item");
  git(root, "switch", "-q", "GH-24-link");
}

export const treeOf = (root, part) => path.join(path.dirname(root), "shop-worktrees", part);
