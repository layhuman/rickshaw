// Running other programs. git and gh never go through a shell; the project's own
// commands (verify, install) do, because `pnpm` is a .cmd file on Windows.
import { spawnSync } from "node:child_process";

/** An expected failure: the message is for the user, without a stack trace. */
export class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export function run(command, args, { cwd, input, allowFail = false } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error) {
    if (result.error.code === "ENOENT") throw new CliError(`\`${command}\` was not found. Is it installed?`);
    throw result.error;
  }
  const outcome = {
    ok: result.status === 0,
    out: result.stdout.replace(/\r?\n$/, ""),
    err: result.stderr.trim(),
  };
  if (!outcome.ok && !allowFail) {
    // An argument can be a whole query or text; its first line is enough to recognize it.
    const shown = args.map((arg) => arg.replace(/\r?\n[\s\S]*/, " ..."));
    throw new CliError(`\`${command} ${shown.join(" ")}\` failed:\n${outcome.err || outcome.out}`);
  }
  return outcome;
}

/** Runs a command line from the project settings, showing its output. Returns whether it passed. */
export function runProjectCommand(commandLine, cwd) {
  const result = spawnSync(commandLine, { cwd, shell: true, stdio: ["ignore", 2, 2], windowsHide: true });
  if (result.error) throw result.error;
  return result.status === 0;
}
