// Running other programs. git and gh never go through a shell; the project's own
// commands (verify, install) do, because `pnpm` is a .cmd file on Windows.
import { spawn, spawnSync } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import { stripVTControlCharacters } from "node:util";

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

/** How long to wait for the rest of the output once the command itself has ended. A program that it left running may never close it, and cannot print any more after this. */
const LAST_OUTPUT = 2000;

/** The same, and also returns the lines of its output that contain a text. */
export function searchProjectCommand(commandLine, cwd, text) {
  return new Promise((resolve, reject) => {
    const child = spawn(commandLine, { cwd, shell: true, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const found = [];
    const look = (line) => {
      // Git takes no zero byte in an argument, and the others would disturb a terminal.
      const plain = stripVTControlCharacters(line).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
      if (plain.includes(text)) found.push(plain.trim());
    };
    const outputs = [child.stdout, child.stderr].map((stream) => {
      const output = { stream, rest: "", decoder: new StringDecoder("utf8") };
      stream.on("data", (bytes) => {
        process.stderr.write(bytes);
        const lines = (output.rest + output.decoder.write(bytes)).split("\n");
        output.rest = lines.pop();
        lines.forEach(look);
      });
      return output;
    });
    let timer;
    child.on("error", reject);
    child.on("exit", () => {
      timer = setTimeout(() => outputs.forEach(({ stream }) => stream.destroy()), LAST_OUTPUT);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      for (const { rest, decoder } of outputs) look(rest + decoder.end());
      resolve({ passed: code === 0, found });
    });
  });
}
