// npm run test:windows [commit]
// From WSL, runs the tests on the Windows system it belongs to, on a clean copy of a commit (HEAD by default).
// WSL cannot stop a Windows process that it started. So a small script on the Windows side, below,
// runs the tests. It stops them and removes the copy when its input closes, however this side ended.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ON_WINDOWS = `
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const base = import.meta.dirname;
const temp = path.join(base, "temp");
process.chdir(os.tmpdir());
fs.mkdirSync(temp);
process.stdout.on("error", () => {});
process.stderr.on("error", () => {});
let stopped = false;
const started = Date.now();
const tests = spawn("npm.cmd test", { cwd: path.join(base, "copy"), env: { ...process.env, TEMP: temp, TMP: temp }, shell: true, stdio: ["ignore", "inherit", "inherit"], windowsHide: true });
process.stdin.on("error", () => {}).on("close", () => {
  if (tests.exitCode !== null) return;
  stopped = true;
  // taskkill misses a process that is just being started. In the first seconds, that would be npm with all the tests.
  setTimeout(() => {
    if (tests.exitCode === null) spawnSync("taskkill", ["/pid", String(tests.pid), "/t", "/f"], { windowsHide: true });
  }, Math.max(0, started + 5000 - Date.now()));
}).resume();
tests.on("exit", async (code) => {
  // A pretend worker of the launch tests runs on its own, and holds its folder until it ends by itself.
  for (const end = Date.now() + 90_000; fs.existsSync(base); ) {
    try {
      fs.rmSync(base, { recursive: true, force: true });
    } catch (error) {
      if (Date.now() > end) {
        console.error(error.message);
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  process.exit(stopped ? 130 : (code ?? 1));
});
`;

function stop(message) {
  console.error(message);
  process.exit(1);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { maxBuffer: 1024 ** 3, ...options });
  if (result.error?.code === "ENOENT" && command === "node.exe") stop("Cannot find node.exe. Run this in WSL, with Node installed on Windows and on its PATH. Without that, wait for CI.");
  if (result.error || result.status !== 0) stop(`${command} ${args.join(" ")} failed: ${result.error?.message ?? String(result.stderr).trim()}`);
  return result.stdout;
}
const line = (...args) => String(run(...args)).trim();

const top = line("git", ["rev-parse", "--show-toplevel"]);
const commit = line("git", ["rev-parse", "--verify", `${process.argv[2] ?? "HEAD"}^{commit}`]);
const files = run("git", ["archive", "--format=tar", commit], { cwd: top });
const windowsTemp = line("wslpath", ["-u", line("node.exe", ["-p", "require('fs').realpathSync.native(require('os').tmpdir())"])]);

const name = commit.slice(0, 7);
console.log(`Testing ${name} on Windows.`);
if (line("git", ["status", "--porcelain"], { cwd: top })) console.log("Changes that are not committed are not tested.");

let child;
// Set before there is anything to clean up. Everything up to the start of the child is synchronous,
// so a signal that comes earlier is handled just after it, and stops it.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.stdin.end());
const base = fs.mkdtempSync(path.join(windowsTemp, "rickshaw-on-windows-"));
process.on("exit", () => {
  if (!child) fs.rmSync(base, { recursive: true, force: true });
});
fs.mkdirSync(path.join(base, "copy"));
run("tar", ["-x", "-C", path.join(base, "copy")], { input: files });
const tests = path.join(base, "copy", "test");
if (!fs.existsSync(tests) || !fs.readdirSync(tests).some((file) => file.endsWith(".test.mjs"))) stop(`${name} has no tests, so there is nothing to run.`);
fs.writeFileSync(path.join(base, "run.mjs"), ON_WINDOWS);
// Detached, so that Ctrl+C reaches only this process, which then closes the input.
child = spawn("node.exe", [line("wslpath", ["-w", path.join(base, "run.mjs")])], { cwd: windowsTemp, detached: true, stdio: ["pipe", "inherit", "inherit"] });
child.stdin.on("error", () => {});

child.on("close", (code) => {
  if (code === 0) console.log(`All tests of ${name} passed on Windows.`);
  else console.error(code === 130 ? `Stopped. ${name} is not tested on Windows.` : `The tests of ${name} failed on Windows.`);
  if (fs.existsSync(base)) console.error(`Could not remove the copy. Delete it by hand: ${base}`);
  process.exitCode = code ?? 1;
});
