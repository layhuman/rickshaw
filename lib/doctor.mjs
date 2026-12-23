// `rickshaw doctor`: checks a person's computer, the project's settings and the access to the tracker.
// It only reads. It sends a token only through the tracker's adapter, as the other commands do.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "./config.mjs";
import { Git } from "./git.mjs";
import { onPath } from "./launch.mjs";
import { CliError, run } from "./run.mjs";
import { openTracker } from "./trackers/index.mjs";
import { UPDATE, isOlder, projectVersion, version } from "./version.mjs";

/** The first version with `git merge --no-autostash`, which `finish` uses. */
const OLDEST_GIT = "2.27.0";
/** The first version with `gh project`. */
const OLDEST_GH = "2.31.0";

/**
 * Tool -> how its sign-in shows without starting it: a file, or a variable. The file is never opened.
 * A tool that is not here, or a system without the file, gets no remark about it.
 */
const SIGN_INS = {
  kilo: ({ env, home }) => ({ file: path.join(env.XDG_DATA_HOME || path.join(home, ".local", "share"), "kilo", "auth.json"), variables: [], how: "Run `kilo auth login`, unless your model's key is in the environment." }),
  claude: ({ env, home, platform }) =>
    // On macOS, Claude Code keeps it in the system's keychain.
    platform === "darwin"
      ? null
      : {
          file: path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), ".credentials.json"),
          variables: ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"],
          how: "Run `claude auth login`, unless you give it a key in another way.",
        },
};

const ok = (text) => ({ level: "ok", text });
const warning = (text, fix) => ({ level: "warning", text, fix });
const problem = (text, fix) => ({ level: "problem", text, fix });

const REAL = { cwd: process.cwd(), env: process.env, home: os.homedir(), platform: process.platform, node: process.versions.node, run, find: onPath, tracker: openTracker };

/** @param given what the checks look at; tests pass their own */
export function doctor(args, given = {}) {
  parseArgs({ args });
  const system = { ...REAL, ...given };
  const secrets = ["YOUTRACK_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"].map((name) => system.env[name]).filter(Boolean);
  const count = { ok: 0, warning: 0, problem: 0 };
  const show = (title, results) => {
    const lines = results.map(({ level, text, fix }) => {
      count[level] += 1;
      return `  ${level.padEnd(8)} ${[text, ...(fix ? [`To fix: ${fix}`] : [])].join("\n").replaceAll("\n", `\n${" ".repeat(11)}`)}\n`;
    });
    // No message should hold a token. If one ever does, it must not get further than this.
    process.stdout.write(`${title}\n${secrets.reduce((text, secret) => text.replaceAll(secret, "***"), lines.join(""))}\n`);
  };

  const git = checkProgram(system, "git", OLDEST_GIT, "Install a newer git: https://git-scm.com/downloads");
  const gh = checkProgram(system, "gh", OLDEST_GH, "Install a newer GitHub CLI: https://cli.github.com");
  const { root, config, results } = git.exists ? checkProject(system) : { results: [problem("The project was not checked, because git is missing.", "Install git, then run this again.")] };
  const usesGithub = config?.tracker.type !== "youtrack";
  // With YouTrack, only `finish` asks GitHub, and only when the branch itself is not in the main branch.
  const optional = (one) => (!usesGithub && one.level === "problem" ? { ...one, level: "warning", text: `${one.text} With YouTrack, only \`rickshaw finish\` needs it, after a squash merge.` } : one);

  show("This computer", [checkNode(system), git.result, ...(git.exists ? checkIdentity(system, root) : []), optional(gh.result), ...(gh.exists && !usesGithub ? [optional(checkGithub(system))] : [])]);
  show("This project", results);
  if (config) {
    show("The tracker", usesGithub && gh.result.level === "problem" ? [problem("The tracker was not checked, because it needs the GitHub CLI.", "Do what is said about `gh` above, then run this again.")] : checkTracker(system, config));
    const workers = Object.entries(config.workers);
    if (workers.length > 0) show("Workers", workers.flatMap(([name, worker]) => checkWorker(system, name, worker)));
  }

  const amount = (number, word) => `${number} ${word}${number === 1 ? "" : "s"}`;
  process.stdout.write(count.problem + count.warning === 0 ? "Everything is in place.\n" : `${amount(count.problem, "problem")}, ${amount(count.warning, "warning")}.${count.problem === 0 ? " Nothing that is needed is missing." : ""}\n`);
  return count.problem === 0 ? 0 : 1;
}

function checkNode({ node }) {
  const { engines } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const oldest = /\d+/.exec(engines.node)[0];
  return isOlder(node, `${oldest}.0.0`) ? problem(`Node is ${node}, and Rickshaw needs ${oldest} or newer.`, "Install a newer Node: https://nodejs.org") : ok(`Node ${node}`);
}

function checkProgram(system, name, oldest, fix) {
  let out;
  try {
    ({ out } = system.run(name, ["--version"], { cwd: system.cwd }));
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return { exists: false, result: problem(error.message, fix) };
  }
  const found = /\d+\.\d+(\.\d+)?/.exec(out)?.[0];
  if (!found) return { exists: true, result: warning(`\`${name}\` does not say which version it is.`, `Make sure that it is ${oldest} or newer.`) };
  return { exists: true, result: isOlder(found, oldest) ? problem(`\`${name}\` is ${found}, and Rickshaw needs ${oldest} or newer.`, fix) : ok(`${name} ${found}`) };
}

function checkIdentity(system, root) {
  return [["name", "Your Name"], ["email", "you@example.com"]].map(([key, example]) => {
    const variables = [`GIT_AUTHOR_${key.toUpperCase()}`, `GIT_COMMITTER_${key.toUpperCase()}`];
    const isSet = variables.every((name) => system.env[name]) || system.run("git", ["config", "--get", `user.${key}`], { cwd: root ?? system.cwd, allowFail: true }).out !== "";
    return isSet ? ok(`git has your ${key}`) : problem(`git does not know your ${key}, so it cannot commit.`, `git config --global user.${key} "${example}"`);
  });
}

function checkGithub(system) {
  return system.run("gh", ["auth", "status"], { cwd: system.cwd, allowFail: true }).ok ? ok("Signed in to GitHub") : problem("`gh` is not signed in, or GitHub could not be reached.", "gh auth login");
}

/** The settings are null when they cannot be used. */
function checkProject({ cwd }) {
  let git;
  try {
    git = Git.open(cwd);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return { results: [problem(error.message, "Go to the project's folder and run this there.")] };
  }
  const root = git.cwd;
  const theirs = projectVersion(root);
  const own = version();
  const results = [];
  if (!theirs) results.push(problem("Rickshaw's skills are not installed in this project.", "rickshaw install"));
  else if (isOlder(own, theirs)) results.push(problem(`This project uses Rickshaw ${theirs}, and yours is ${own}.`, UPDATE));
  else results.push(ok(`Rickshaw ${own}; the project's skills are from ${theirs}`));
  try {
    const config = loadConfig(root, git.mainCheckout());
    return { root, config, results: [...results, ok("The settings can be used")] };
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return { root, config: null, results: [...results, problem(error.message, error.message.includes("rickshaw install") ? undefined : "Correct that file. The README of Rickshaw explains the settings.")] };
  }
}

function checkTracker(system, config) {
  try {
    return system.tracker(config).check();
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return [problem(error.message)];
  }
}

function checkWorker(system, name, { tool }) {
  if (!system.find(tool)) return [warning(`${name}: \`${tool}\` was not found.`, `Install it, so that \`${tool}\` is on your PATH. Without it, start this worker by hand with the prompt that the lead gives you.`)];
  const signIn = SIGN_INS[tool]?.(system);
  if (!signIn) return [ok(`${name}: \`${tool}\` is installed. Its sign-in cannot be checked from here`)];
  if (fs.existsSync(signIn.file) || signIn.variables.some((variable) => system.env[variable])) return [ok(`${name}: \`${tool}\` is installed and has a sign-in`)];
  return [warning(`${name}: \`${tool}\` is installed, but no sign-in was found.`, signIn.how)];
}
