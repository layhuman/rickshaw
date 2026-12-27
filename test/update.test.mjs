import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { isQuiet, look, newestRelease, suggestUpdate } from "../lib/update.mjs";
import { commit, git, project, rickshaw, write } from "./helpers.mjs";

const HOUR = 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const BIN = fileURLToPath(new URL("../bin/rickshaw.mjs", import.meta.url));

/** A cache folder of its own, and a repository with releases. */
function setUp(t, tags = ["v0.9.0", "v0.10.0", "v0.10.0-beta", "later", "v7"]) {
  const root = project(t);
  const cache = path.join(root, "../cache");
  for (const tag of tags) git(root, "tag", tag);
  const { RICKSHAW_NO_UPDATE_CHECK: _, CI: __, ...rest } = process.env;
  const env = { ...rest, XDG_CACHE_HOME: cache, LOCALAPPDATA: cache };
  let looks = 0;
  const suggest = (now, more = {}) => {
    const mock = t.mock.method(process.stderr, "write", () => true);
    try {
      suggestUpdate({ env, now, own: "0.9.0", later: () => (looks += 1), ...more });
      return mock.mock.calls.map((call) => call.arguments[0]).join("");
    } finally {
      mock.mock.restore();
    }
  };
  return { root, cache, env, suggest, looks: () => looks };
}

test("a newer release is named once a day, and looked for once a day", (t) => {
  const { root, env, suggest, looks } = setUp(t);
  assert.equal(suggest(NOW), "", "nothing is known yet");
  assert.equal(looks(), 1);
  look({ env, source: root });
  assert.match(suggest(NOW + HOUR), /^rickshaw: version 0\.10\.0 is out, and yours is 0\.9\.0\. To update: npm install -g \S+\n$/);
  assert.equal(suggest(NOW + 2 * HOUR), "");
  assert.equal(looks(), 1);
  assert.match(suggest(NOW + 26 * HOUR), /0\.10\.0 is out/);
  assert.equal(looks(), 2);
  // The clock was wrong before, and is right again.
  assert.match(suggest(NOW - 100 * HOUR), /0\.10\.0 is out/);
});

test("nothing is said with the newest release, or a newer one", (t) => {
  const { root, env, suggest } = setUp(t);
  look({ env, source: root });
  for (const own of ["0.10.0", "0.11.0", "1.0.0"]) assert.equal(suggest(NOW, { own }), "");
});

test("nothing is said or looked for where nobody wants to know", (t) => {
  const { root, cache, env, suggest, looks } = setUp(t);
  look({ env, source: root });
  for (const name of ["RICKSHAW_NO_UPDATE_CHECK", "CI", "RICKSHAW_RUN"]) assert.equal(suggest(NOW, { env: { ...env, [name]: "true" } }), "", name);
  assert.equal(looks(), 0);
  assert.deepEqual(fs.readdirSync(path.join(cache, "rickshaw")), ["update-newest.json"]);
  assert.equal(isQuiet({ CI: "false", RICKSHAW_NO_UPDATE_CHECK: "0" }), false);
});

test("without a connection, access or a release, there is no newest one, and what was found before stays", (t) => {
  const { root, env, suggest } = setUp(t);
  look({ env, source: root });
  assert.equal(newestRelease({ source: path.join(root, "nowhere"), env }), null);
  look({ env, source: path.join(root, "nowhere") });
  assert.match(suggest(NOW), /0\.10\.0 is out/);
  const empty = setUp(t, []);
  assert.equal(newestRelease({ source: empty.root, env }), null);
});

test("damaged files and a cache that cannot be written never stop a command", (t) => {
  const { cache, env, suggest, looks } = setUp(t);
  for (const name of ["update-seen.json", "update-newest.json"]) for (const text of ["", "null", "[", '{"version":7,"told":"x"}']) {
    write(cache, `rickshaw/${name}`, text);
    assert.equal(suggest(NOW), "");
  }
  const file = path.join(cache, "a-file");
  fs.writeFileSync(file, "");
  const before = looks();
  assert.equal(suggest(NOW, { env: { ...env, XDG_CACHE_HOME: file, LOCALAPPDATA: file } }), "");
  assert.equal(looks(), before, "otherwise every command would look");
});

test("a command prints the notice on standard error only, and not beside the warning about the project", (t) => {
  const { root, cache, env } = setUp(t);
  rickshaw(root, "install");
  commit(root, "skills");
  write(cache, "rickshaw/update-newest.json", '{"version":"99.0.0"}');
  // Looked just now, so that no real look starts.
  const fresh = () => write(cache, "rickshaw/update-seen.json", JSON.stringify({ looked: Date.now() }));
  const run = () => {
    fresh();
    return spawnSync(process.execPath, [BIN, "try"], { cwd: root, encoding: "utf8", env });
  };
  const told = run();
  assert.equal(told.status, 0, told.stderr);
  assert.match(told.stderr, /version 99\.0\.0 is out/);
  assert.doesNotMatch(told.stdout, /99\.0\.0/);
  const lead = path.join(root, ".agents/skills/rickshaw-lead/SKILL.md");
  fs.writeFileSync(lead, fs.readFileSync(lead, "utf8").replace(/Installed by rickshaw \S+\./, "Installed by rickshaw 98.0.0."));
  const { stderr } = run();
  assert.match(stderr, /this project uses version 98\.0\.0/);
  assert.doesNotMatch(stderr, /is out/);
});
