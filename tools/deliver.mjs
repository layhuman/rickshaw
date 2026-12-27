// npm run deliver [-- --push]
// Copies the packaged files of a release to the repository that people install Rickshaw from. This repository stays the
// source: nothing is ever read back from there. Without --push, it only shows what would change.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { CliError, run } from "../lib/run.mjs";
import { INSTALL_FROM, isOlder } from "../lib/version.mjs";

const say = (text) => process.stdout.write(`${text}\n`);

/** The files that npm would put into the package, with forward slashes. */
function packagedFiles(source) {
  // npm is a .cmd file on Windows, which only a shell can start. The command line is fixed.
  const result = spawnSync("npm pack --dry-run --json", { cwd: source, encoding: "utf8", shell: true, windowsHide: true });
  if (result.status !== 0) throw new CliError(`npm could not list the files of the package:\n${result.stderr}`);
  return JSON.parse(result.stdout)[0].files.map((file) => file.path);
}

/** Only what is committed may leave, and nothing that names the organization of the source. */
function checkFiles(source, files, git) {
  const committed = new Set(git("ls-files", "-z").split("\0"));
  const stray = files.filter((file) => !committed.has(file));
  if (stray.length > 0) throw new CliError(`These files would be in the package, but are not committed: ${stray.join(", ")}. Move them away, then run this again.`);
  const { owner } = JSON.parse(fs.readFileSync(path.join(source, ".rickshaw/project.json"), "utf8")).tracker;
  const naming = files.filter((file) => `${file}\n${fs.readFileSync(path.join(source, file), "utf8")}`.toLowerCase().includes(owner.toLowerCase()));
  if (naming.length > 0) throw new CliError(`These files name "${owner}", which the people who install Rickshaw must not see: ${naming.join(", ")}. Remove it there first.`);
}

export function deliver({ source, target, push }) {
  const git = (...args) => run("git", args, { cwd: source }).out;
  if (git("status", "--porcelain")) throw new CliError("There are changes that are not committed. Only a released commit can be delivered.");
  const { mainBranch = "main" } = JSON.parse(fs.readFileSync(path.join(source, ".rickshaw/project.json"), "utf8"));
  git("fetch", "--quiet", "origin");
  const commit = git("rev-parse", "HEAD");
  if (commit !== git("rev-parse", `refs/remotes/origin/${mainBranch}`)) throw new CliError(`This is not the latest ${mainBranch} on origin. Switch to it and update it, then run this again.`);

  const identity = ["name", "email"].flatMap((key) => {
    const value = run("git", ["config", "--get", `user.${key}`], { cwd: source, allowFail: true }).out;
    if (!value) throw new CliError(`git does not know your ${key}, which the delivery's commit needs. Set it: git config --global user.${key} "..."`);
    return ["-c", `user.${key}=${value}`];
  });

  const files = packagedFiles(source);
  checkFiles(source, files, git);
  const { version } = JSON.parse(fs.readFileSync(path.join(source, "package.json"), "utf8"));
  const tag = `v${version}`;

  const base = fs.mkdtempSync(path.join(os.tmpdir(), "rickshaw-deliver-"));
  try {
    const copy = path.join(base, "copy");
    run("git", ["clone", "--quiet", target, copy], { cwd: base });
    const there = (...args) => run("git", args, { cwd: copy }).out;
    if (there("tag", "--list", tag)) throw new CliError(`${version} was delivered already. Give this release a new version in package.json.`);
    const manifest = path.join(copy, "package.json");
    const last = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, "utf8")).version : null;
    if (last && !isOlder(last, version)) throw new CliError(`${last} was delivered already, and this is ${version}. Give this release a newer version in package.json.`);

    for (const name of fs.readdirSync(copy)) if (name !== ".git") fs.rmSync(path.join(copy, name), { recursive: true, force: true });
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(copy, file)), { recursive: true });
      fs.copyFileSync(path.join(source, file), path.join(copy, file));
    }
    // Otherwise, git on Windows may change the line endings of what people install.
    fs.writeFileSync(path.join(copy, ".gitattributes"), "* text=auto eol=lf\n");
    // Also what the person's own list of ignored files would leave out.
    there("add", "--all", "--force");
    say(`${last ? `${last} -> ${version}` : `${version}, the first release there`}, ${files.length} files, to ${target}\n\n${there("diff", "--cached", "--stat")}\n`);
    if (!push) return void say("Nothing has been delivered. To do it: npm run deliver -- --push");

    there(...identity, "commit", "--quiet", "-m", `Rickshaw ${version}`);
    there("tag", "--no-sign", tag);
    // All or nothing: a version is never there without its tag.
    there("push", "--quiet", "--atomic", "origin", `HEAD:refs/heads/${mainBranch}`, `refs/tags/${tag}`);
    say(`Delivered ${version}, with the tag ${tag}.`);
  } finally {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  try {
    const { values } = parseArgs({ options: { push: { type: "boolean", default: false } } });
    deliver({ source: fileURLToPath(new URL("..", import.meta.url)), target: INSTALL_FROM, push: values.push });
  } catch (error) {
    if (!(error instanceof CliError) && !error.code?.startsWith?.("ERR_PARSE_ARGS")) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
