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
import { checkSignIn } from "./trackers/github-projects.mjs";
import { openTracker } from "./trackers/index.mjs";
import { isQuiet, newestRelease } from "./update.mjs";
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

const REAL = { cwd: process.cwd(), env: process.env, home: os.homedir(), platform: process.platform, node: process.versions.node, run, find: onPath, tracker: openTracker, newest: (env) => newestRelease({ env, seconds: 10 }), write: (text) => process.stdout.write(text) };

const AGAIN = "Solve what this message says, then run this again.";

/** Runs one check. Whatever goes wrong in it, the others still run. */
async function attempt(check, fix = AGAIN) {
  try {
    return await check();
  } catch (error) {
    return [error instanceof CliError ? problem(error.message, fix) : problem(`This could not be checked: ${error.message}`, AGAIN)];
  }
}

/** @param given what the checks look at; tests pass their own */
export async function doctor(args, given = {}) {
  parseArgs({ args });
  const system = { ...REAL, ...given };
  const secrets = ["YOUTRACK_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"].map((name) => system.env[name]?.trim()).filter(Boolean);
  const count = { ok: 0, warning: 0, problem: 0 };
  const show = (title, results) => {
    // No message should hold a token. If one ever does, it must not get further than this.
    const mask = (message) => secrets.reduce((text, secret) => text.replaceAll(secret, "***"), message);
    const lines = results.map(({ level, text, fix }) => {
      count[level] += 1;
      return `  ${level.padEnd(8)} ${mask([text, ...(fix ? [`To fix: ${fix}`] : [])].join("\n")).replaceAll("\n", `\n${" ".repeat(11)}`)}\n`;
    });
    system.write(`${title}\n${lines.join("")}\n`);
  };

  const git = checkProgram(system, "git", OLDEST_GIT, "Install a newer git: https://git-scm.com/downloads");
  const gh = checkProgram(system, "gh", OLDEST_GH, "Install a newer GitHub CLI: https://cli.github.com");
  const { root, config, results } = git.exists ? await readProject(system) : { results: [problem("The project was not checked, because git is missing.", "Install git, then run this again.")] };
  const usesGithub = config?.tracker.type !== "youtrack";
  // With YouTrack, only `finish` asks GitHub, and only when the branch itself is not in the main branch.
  const optional = (one) => (!usesGithub && one.level === "problem" ? { ...one, level: "warning", text: `${one.text} With YouTrack, only \`rickshaw finish\` needs it, after a squash merge.` } : one);

  // A project that needs a newer version says so itself, and once is enough.
  const isTooOld = results.some((one) => one.fix === UPDATE);
  show("This computer", [checkNode(system), ...(isTooOld ? [] : await attempt(() => checkUpdate(system))), git.result, ...(git.exists ? await attempt(() => checkIdentity(system, root)) : []), optional(gh.result), ...(gh.exists && !(config && usesGithub) ? (await attempt(() => [checkSignIn((args) => system.run("gh", args, { cwd: system.cwd }).out, { needsBoard: false })])).map(optional) : [])]);
  show("This project", results);
  if (config) {
    show("The tracker", usesGithub && gh.result.level === "problem" ? [problem("The tracker was not checked, because it needs the GitHub CLI.", "Do what is said about `gh` above, then run this again.")] : await attempt(() => system.tracker(config).check(), null));
    const workers = Object.entries(config.workers);
    if (workers.length > 0) show("Workers", (await Promise.all(workers.map(([name, worker]) => attempt(() => checkWorker(system, name, worker))))).flat());
  }

  const amount = (number, word) => `${number} ${word}${number === 1 ? "" : "s"}`;
  system.write(count.problem + count.warning === 0 ? "Everything is in place.\n" : `${amount(count.problem, "problem")}, ${amount(count.warning, "warning")}.${count.problem === 0 ? " Nothing that is needed is missing." : ""}\n`);
  return count.problem === 0 ? 0 : 1;
}

function checkNode({ node }) {
  const { engines } = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const oldest = /\d+/.exec(engines.node)[0];
  return isOlder(node, `${oldest}.0.0`) ? problem(`Node is ${node}, and Rickshaw needs ${oldest} or newer.`, "Install a newer Node: https://nodejs.org") : ok(`Node ${node}`);
}

/** Without a connection or a release, there is nothing to say. */
async function checkUpdate({ env, newest }) {
  const latest = isQuiet(env) ? null : await newest(env);
  return latest && isOlder(version(), latest) ? [warning(`Rickshaw ${latest} is out, and yours is ${version()}.`, UPDATE)] : [];
}

function checkProgram(system, name, oldest, fix) {
  let out;
  try {
    ({ out } = system.run(name, ["--version"], { cwd: system.cwd }));
  } catch (error) {
    return { exists: false, result: problem(error instanceof CliError ? error.message : `\`${name}\` cannot be started: ${error.message}`, fix) };
  }
  const found = /\d+\.\d+(\.\d+)?/.exec(out)?.[0];
  if (!found) return { exists: true, result: warning(`\`${name}\` does not say which version it is.`, `Make sure that it is ${oldest} or newer.`) };
  return { exists: true, result: isOlder(found, oldest) ? problem(`\`${name}\` is ${found}, and Rickshaw needs ${oldest} or newer.`, fix) : ok(`${name} ${found}`) };
}

function checkIdentity(system, root) {
  const setting = (key) => system.run("git", ["config", "--get", key], { cwd: root ?? system.cwd, allowFail: true }).out;
  return [["name", "Your Name"], ["email", "you@example.com"]].map(([key, example]) => {
    // The places where git itself looks, for the author and the committer of a commit.
    const isSet = setting(`user.${key}`) || (key === "email" && system.env.EMAIL) || ["author", "committer"].every((role) => system.env[`GIT_${role}_${key}`.toUpperCase()] || setting(`${role}.${key}`));
    return isSet ? ok(`git has your ${key}`) : problem(`git does not know your ${key}.`, `git config --global user.${key} "${example}"`);
  });
}

function checkVersion(root) {
  const theirs = projectVersion(root);
  const own = version();
  if (!theirs) return problem("Rickshaw's skills are not installed in this project.", "rickshaw install");
  if (isOlder(own, theirs)) return problem(`This project uses Rickshaw ${theirs}, and yours is ${own}.`, UPDATE);
  if (isOlder(theirs, own)) return warning(`The project's skills are from Rickshaw ${theirs}, and yours is ${own}.`, "One person runs `rickshaw install` on a small branch, and merges it.");
  return ok(`Rickshaw ${own}; the project's skills are from ${theirs}`);
}

/** Words in a skill's name that stand for a job of Rickshaw's skills, and words that say nothing about the job. */
const JOBS = new Set("commit commits edit edits handoff handoffs handover handovers idea ideas intake issue issues merge plan planner planning plans pr prs review reviewer reviews roadmap triage worktree worktrees".split(" "));
const FILLERS = new Set("a branch change changes code create do feature git github item items make my new open project pull quick release request requests run setup small start task tasks the tracker work workflow write".split(" "));

/** The project's own skills that seem to do what Rickshaw's do. Only a guess from the name, so every word has to fit: `security-review` is a job of its own. */
function checkOwnSkills(root) {
  const names = [".agents/skills", ".claude/skills"].flatMap((folder) => {
    try {
      return fs.readdirSync(path.join(root, folder)).filter((name) => fs.existsSync(path.join(root, folder, name, "SKILL.md")));
    } catch (error) {
      if (["ENOENT", "ENOTDIR"].includes(error.code)) return [];
      throw error;
    }
  });
  const found = [...new Set(names)].sort().filter((name) => {
    const words = name.toLowerCase().replace(/pull[^a-z0-9]*request/, "pr").split(/[^a-z0-9]+/).filter(Boolean);
    return words.some((word) => JOBS.has(word)) && words.every((word) => JOBS.has(word) || FILLERS.has(word));
  });
  if (found.length === 0) return [];
  return [warning(`By their names, these skills of the project may do the same as Rickshaw's: ${found.join(", ")}. Agents would then follow two workflows.`, "Ask your agent to compare them, with the rickshaw-setup skill. If they do something else, leave them, and ignore this.")];
}

/** The settings are null when they cannot be used. */
async function readProject({ cwd }) {
  let git;
  try {
    git = Git.open(cwd);
  } catch (error) {
    return { results: [problem(error.message, /not inside/.test(error.message) ? "Go to the project's folder and run this there." : AGAIN)] };
  }
  const root = git.cwd;
  const results = [...(await attempt(() => [checkVersion(root)])), ...(await attempt(() => checkOwnSkills(root)))];
  try {
    const config = loadConfig(root, git.mainCheckout());
    return { root, config, results: [...results, ok("The settings can be used")] };
  } catch (error) {
    return { root, config: null, results: [...results, problem(error.message, error.message.includes("rickshaw install") ? undefined : "Correct the file that is named here. The README of Rickshaw explains the settings.")] };
  }
}

function checkWorker(system, name, { tool }) {
  if (!system.find(tool)) return [warning(`${name}: \`${tool}\` was not found.`, `Install it, so that \`${tool}\` is on your PATH. Without it, start this worker by hand with the prompt that the lead gives you.`)];
  const signIn = SIGN_INS[tool]?.(system);
  if (!signIn) return [ok(`${name}: \`${tool}\` is installed. Its sign-in cannot be checked from here`)];
  if (fs.existsSync(signIn.file) || signIn.variables.some((variable) => system.env[variable])) return [ok(`${name}: \`${tool}\` is installed and has a sign-in`)];
  return [warning(`${name}: \`${tool}\` is installed, but no sign-in was found.`, signIn.how)];
}
