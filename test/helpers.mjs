import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url));

export const SETTINGS = {
  verify: "node check.mjs {base}",
  tracker: { type: "github-projects", owner: "acme", repo: "acme/shop", project: 1 },
};

// Keeps the developer's own git settings (signing, hooks, default branch) out of the tests.
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};
Object.assign(process.env, ENV);

/** A temporary project: a git repository with settings and a check that fails when `broken` exists. */
export function project(t, settings = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rickshaw-")));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
  const root = path.join(base, "shop");
  fs.mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  write(root, ".rickshaw/project.json", JSON.stringify({ ...SETTINGS, ...settings }, null, 2));
  write(root, "check.mjs", 'import fs from "node:fs";\nprocess.exit(fs.existsSync("broken") ? 1 : 0);\n');
  commit(root, "start");
  return root;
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

export function rickshaw(cwd, ...args) {
  const result = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", env: ENV });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

/** Starts a command and resolves when it ends. */
export function rickshawLater(cwd, ...args) {
  const child = spawn(process.execPath, [BIN, ...args], { cwd, env: ENV });
  let out = "";
  child.stdout.on("data", (chunk) => (out += chunk));
  return new Promise((resolve) => child.on("close", (code) => resolve({ code, out })));
}
