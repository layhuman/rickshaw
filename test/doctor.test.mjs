import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { doctor } from "../lib/doctor.mjs";
import { CliError, run } from "../lib/run.mjs";
import { githubProjects } from "../lib/trackers/github-projects.mjs";
import { openTracker } from "../lib/trackers/index.mjs";
import { fakeGh } from "./fake-gh.mjs";
import { SETTINGS, git, project, rickshaw, write } from "./helpers.mjs";
import { printed } from "./lifecycle-setup.mjs";

const YOUTRACK = { type: "youtrack", url: "https://acme.youtrack.cloud", project: "WEB" };
const LEAD = ".agents/skills/rickshaw-lead/SKILL.md";

/** A project with the skills installed, and a computer that has everything. `given` changes what the checks see. */
function setUp(t, { settings, versions = {}, gh = fakeGh(), signedIn = true, ...given } = {}) {
  const root = project(t, settings);
  rickshaw(root, "install");
  const home = path.join(root, "../home");
  const calls = [];
  const answers = { git: "git version 2.43.0.windows.1", gh: "gh version 2.45.0 (2025-07-18)", ...versions };
  const system = {
    cwd: root,
    env: {},
    home,
    platform: "linux",
    node: "22.14.0",
    newest: () => null,
    find: (tool) => `/bin/${tool}`,
    tracker: (config) => githubProjects(config.tracker, gh.gh),
    run(name, args, options) {
      calls.push([name, ...args]);
      if (answers[name] === null) throw new CliError(`\`${name}\` was not found. Is it installed?`);
      if (args[0] === "--version") return { ok: true, out: answers[name], err: "" };
      if (name === "gh" && !signedIn) throw new CliError("`gh api -i user` failed:\ngh: Bad credentials (HTTP 401)");
      if (name === "gh") return { ok: true, out: "HTTP/2.0 200 OK\r\nX-Oauth-Scopes: repo\r\n\r\n{}", err: "" };
      return run(name, args, options);
    },
    ...given,
  };
  git(root, "config", "user.name", "Ben");
  git(root, "config", "user.email", "ben@example.com");
  const check = (more = {}) => {
    let code;
    const out = printed(t, () => (code = doctor([], { ...system, ...more })));
    return { code, out };
  };
  return { root, home, calls, check };
}

/** The lines of one level, each with its fix. */
const having = (out, level) => out.split(/\n(?= {2}\w)/).filter((part) => part.trimStart().startsWith(level)).map((part) => part.replace(/\s+/g, " ").trim());

test("doctor finds nothing wrong where everything is in place, and changes nothing", (t) => {
  const { root, check, calls } = setUp(t);
  const state = () => [git(root, "status", "--porcelain", "--ignored"), git(root, "for-each-ref"), fs.readdirSync(root), fs.readFileSync(path.join(root, ".git/config"), "utf8")];
  const before = state();
  const { code, out } = check();
  assert.equal(code, 0, out);
  assert.match(out, /Everything is in place/);
  assert.deepEqual([...having(out, "problem"), ...having(out, "warning")], []);
  assert.deepEqual(state(), before);
  for (const call of calls) assert.match(call.join(" "), /^(git|gh) --version$|^git config --get (user|author|committer)\.(name|email)$/);
});

for (const [name, options, pattern] of [
  ["an old Node", { node: "20.9.0" }, /Node is 20\.9\.0.*22 or newer.*To fix: .*nodejs\.org/],
  ["an old git", { versions: { git: "git version 2.26.2" } }, /`git` is 2\.26\.2.*2\.27\.0 or newer.*To fix: Install/],
  ["an old gh", { versions: { gh: "gh version 2.30.0 (2023-05-30)" } }, /`gh` is 2\.30\.0.*2\.31\.0.*To fix: Install/],
  ["no gh", { versions: { gh: null } }, /`gh` was not found.*To fix: Install/],
]) {
  test(`doctor reports ${name}`, (t) => {
    const { check } = setUp(t, options);
    const { code, out } = check();
    assert.equal(code, 1);
    assert.match(having(out, "problem")[0], pattern);
    assert.match(out, /The settings can be used/);
  });
}

test("doctor reports a missing git, and still checks the rest of the computer", (t) => {
  const { code, out } = setUp(t, { versions: { git: null } }).check();
  assert.equal(code, 1);
  assert.match(having(out, "problem").join("\n"), /`git` was not found[\s\S]*project was not checked/);
  assert.match(out, /ok +gh 2\.45\.0/);
});

test("doctor reports a missing name and email, wherever git would look for them", (t) => {
  const { root, check } = setUp(t);
  git(root, "config", "--unset", "user.name");
  git(root, "config", "--unset", "user.email");
  const { code, out } = check();
  assert.equal(code, 1);
  assert.match(having(out, "problem").join("\n"), /your name.*git config --global user\.name[\s\S]*your email.*git config --global user\.email/);
  const env = { GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "b", GIT_COMMITTER_NAME: "c", GIT_COMMITTER_EMAIL: "d" };
  assert.equal(check({ env }).code, 0);
  git(root, "config", "user.name", "Ben");
  assert.equal(check({ env: { EMAIL: "ben@example.com" } }).code, 0);
  git(root, "config", "author.email", "ben@example.com");
  assert.equal(check().code, 1);
  git(root, "config", "committer.email", "ben@example.com");
  assert.equal(check().code, 0);
});

test("doctor reports what is wrong with the project, and still checks the computer", (t) => {
  const { root, check } = setUp(t);
  const problems = (more) => {
    const { code, out } = check(more);
    assert.equal(code, 1);
    assert.match(out, /ok +Node 22/);
    return having(out, "problem").join("\n");
  };
  const lead = fs.readFileSync(path.join(root, LEAD), "utf8");
  write(root, LEAD, lead.replace(/Installed by rickshaw \S+\. Do/, "Installed by rickshaw 99.0.0. Do"));
  assert.match(problems(), /uses Rickshaw 99\.0\.0.*To fix: npm install -g/);
  fs.rmSync(path.join(root, LEAD));
  assert.match(problems(), /skills are not installed.*To fix: rickshaw install/);
  write(root, LEAD, lead);

  write(root, ".rickshaw/project.json", JSON.stringify({ ...SETTINGS, typo: 1 }));
  assert.match(problems(), /"typo" is not a known setting.*To fix: Correct the file/);
  write(root, ".rickshaw/project.json", JSON.stringify({ ...SETTINGS, maintainers: [], releases: "nobody" }));
  assert.match(problems(), /"maintainers" must be a list.*"releases" must be.*To fix: Correct the file/);
  fs.rmSync(path.join(root, ".rickshaw/project.json"));
  assert.match(problems(), /has no \.rickshaw\/project\.json\. Run `rickshaw install`/);
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "rickshaw-outside-"));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  assert.match(problems({ cwd: outside }), /not inside a git repository.*To fix: Go to the project/);
});

test("doctor reports what the tracker's check finds, and leaves a missing Staged alone", (t) => {
  const bad = setUp(t, { gh: fakeGh({ scopes: "repo" }) }).check();
  assert.equal(bad.code, 1);
  assert.match(having(bad.out, "problem").join(), /To fix: gh auth refresh -s project/);
  const good = setUp(t, { gh: fakeGh({ columns: ["Decide", "Todo", "Doing", "In Review", "Merged", "Live", "Dropped"] }) }).check();
  assert.equal(good.code, 0, good.out);
});

test("with YouTrack, gh is optional, and a missing token is a problem", (t) => {
  const { check, calls } = setUp(t, { settings: { tracker: YOUTRACK }, signedIn: false, tracker: () => ({ check: () => [] }) });
  const { code, out } = check();
  assert.equal(code, 0, out);
  assert.match(having(out, "warning").join(), /does not accept your sign-in.*only `rickshaw finish`.*To fix: gh auth login(?! -s)/);
  assert.doesNotMatch(out, /s3cret/);
  assert.ok(calls.some((call) => call.join(" ") === "gh api -i user"));
  const missing = check({ tracker: openTracker });
  assert.equal(missing.code, 1);
  assert.match(having(missing.out, "problem").join(), /YOUTRACK_TOKEN is not set\. Make a permanent token/);
});

test("doctor sends no request to an address that is not trusted, and never shows a token", (t) => {
  let isAsked = false;
  const tracker = () => {
    isAsked = true;
    return { check: () => [{ level: "problem", text: "The server said s3cret", fix: "s3cret" }] };
  };
  const { root, check } = setUp(t, { settings: { tracker: YOUTRACK }, tracker, env: { YOUTRACK_TOKEN: "s3cret" } });
  const shown = check();
  assert.equal(isAsked, true);
  assert.match(shown.out, /The server said \*\*\*/);
  assert.doesNotMatch(shown.out, /s3cret/);
  // Also when it is spread over two lines.
  const split = { ...process.env, YOUTRACK_TOKEN: "s3cret\nhalf" };
  const said = () => ({ check: () => [{ level: "problem", text: `Bearer ${split.YOUTRACK_TOKEN} is wrong` }] });
  assert.doesNotMatch(check({ env: split, tracker: said }).out, /s3cret|half/);
  isAsked = false;
  write(root, ".rickshaw/project.json", JSON.stringify({ ...SETTINGS, tracker: { ...YOUTRACK, url: "https://evil.example" } }));
  assert.equal(check().code, 1);
  assert.equal(isAsked, false);
});

test("a worker without its tool or its sign-in is a warning, also for the person's own workers", (t) => {
  const workers = { glm: { tool: "kilo", model: "zai/glm" }, helper: { tool: "claude", model: "sonnet" }, gemini: { tool: "agy", model: "gemini" } };
  const { root, home, check } = setUp(t, { settings: { workers } });
  write(root, ".rickshaw/local.json", JSON.stringify({ workers: { mine: { tool: "kilo", model: "zai/other" } } }));
  const none = check({ find: () => null });
  assert.equal(none.code, 0, none.out);
  assert.equal(having(none.out, "warning").length, 4);
  assert.match(having(none.out, "warning").join("\n"), /glm: `kilo` was not found.*To fix: Install it[\s\S]*mine: `kilo`/);
  assert.match(none.out, /0 problems, 4 warnings\. Nothing that is needed is missing/);

  const unsigned = check();
  assert.equal(unsigned.code, 0);
  assert.match(having(unsigned.out, "warning").join("\n"), /glm: .*no sign-in.*kilo auth login[\s\S]*helper: .*claude auth login/);
  assert.match(unsigned.out, /gemini: `agy` is installed\. Its sign-in cannot be checked/);

  // Only that the files exist counts: these could not be read as sign-ins.
  write(home, ".local/share/kilo/auth.json", "s3cret");
  write(home, ".claude/.credentials.json", "s3cret");
  const signed = check();
  assert.deepEqual(having(signed.out, "warning"), []);
  assert.doesNotMatch(signed.out, /s3cret/);
  fs.rmSync(path.join(home, ".claude"), { recursive: true });
  assert.deepEqual(having(check({ platform: "darwin" }).out, "warning"), []);
  assert.deepEqual(having(check({ env: { ANTHROPIC_API_KEY: "s3cret" } }).out, "warning"), []);
});

test("skills that cannot be read do not stop the other checks", (t) => {
  const { root, check } = setUp(t);
  fs.rmSync(path.join(root, LEAD));
  fs.mkdirSync(path.join(root, LEAD));
  const { code, out } = check();
  assert.equal(code, 1);
  assert.match(having(out, "problem").join(), /could not be checked.*To fix: Solve/);
  assert.match(out, /The settings can be used/);
});

test("without usable settings, the sign-in to GitHub is still checked", (t) => {
  const { root, check } = setUp(t, { signedIn: false });
  write(root, ".rickshaw/project.json", "{");
  assert.match(having(check().out, "problem").join("\n"), /does not accept your sign-in[\s\S]*not valid JSON/);
});

test("a repository that git does not trust is not called a missing one", (t) => {
  const { check } = setUp(t);
  process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = "1";
  t.after(() => delete process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER);
  const { code, out } = check();
  assert.equal(code, 1);
  assert.match(out, /safe\.directory/);
  assert.doesNotMatch(out, /not inside a git repository/);
});

test("an unexpected error in one check does not stop the others", (t) => {
  const workers = { glm: { tool: "kilo", model: "zai/glm" } };
  const { check } = setUp(t, { settings: { workers } });
  const broken = () => {
    throw new TypeError("boom");
  };
  const { code, out } = check({ tracker: () => ({ check: broken }) });
  assert.equal(code, 1);
  assert.match(having(out, "problem").join(), /could not be checked: boom.*To fix: Solve/);
  assert.match(out, /glm: `kilo` is installed/);
  assert.match(having(check({ find: broken }).out, "problem").join(), /boom/);
  const denied = check({ run: (name, args, options) => (name === "gh" ? broken() : run(name, args, options)) });
  assert.match(having(denied.out, "problem").join("\n"), /`gh` cannot be started: boom.*To fix: Install[\s\S]*tracker was not checked, because it needs the GitHub CLI/);
});

test("the person's own workers are found from a worktree", (t) => {
  const { root, check } = setUp(t);
  git(root, "add", "-A");
  git(root, "commit", "-qm", "skills");
  const tree = path.join(root, "../tree");
  git(root, "worktree", "add", "-q", "--detach", tree);
  write(root, ".rickshaw/local.json", JSON.stringify({ workers: { mine: { tool: "kilo", model: "zai/other" } } }));
  assert.match(check({ cwd: tree }).out, /mine: `kilo` is installed/);
});

test("the command itself runs, and its result is the exit code", (t) => {
  const root = project(t, { tracker: YOUTRACK });
  const result = rickshaw(root, "doctor");
  assert.equal(result.code, 1);
  assert.match(result.out, /skills are not installed[\s\S]*YOUTRACK_TOKEN is not set/);
  assert.equal(rickshaw(root, "doctor", "--fix").code, 1);
  // Said once, in its place, and not by the general warning as well.
  rickshaw(root, "install");
  write(root, LEAD, fs.readFileSync(path.join(root, LEAD), "utf8").replace(/Installed by rickshaw \S+\. Do/, "Installed by rickshaw 99.0.0. Do"));
  const old = rickshaw(root, "doctor");
  assert.match(old.out, /uses Rickshaw 99\.0\.0/);
  assert.equal(old.err, "");
});

test("doctor names a newer release once, and only where somebody wants to know", (t) => {
  const { root, check } = setUp(t);
  const newer = { newest: () => "99.0.0" };
  assert.deepEqual(having(check(newer).out, "warning").length, 1);
  assert.match(having(check(newer).out, "warning")[0], /Rickshaw 99\.0\.0 is out.*To fix: npm install -g/);
  assert.equal(check(newer).code, 0);
  assert.doesNotMatch(check({ newest: () => "0.0.1" }).out, /is out/);
  const asked = () => assert.fail("asked for the newest release");
  for (const name of ["RICKSHAW_NO_UPDATE_CHECK", "CI"]) assert.doesNotMatch(check({ env: { [name]: "1" }, newest: asked }).out, /is out|could not be checked/);
  // The project needs a newer version, and says so already.
  const lead = fs.readFileSync(path.join(root, LEAD), "utf8");
  write(root, LEAD, lead.replace(/Installed by rickshaw \S+\./, "Installed by rickshaw 98.0.0."));
  const { out } = check(newer);
  assert.match(out, /This project uses Rickshaw 98\.0\.0/);
  assert.doesNotMatch(out, /is out/);
});
