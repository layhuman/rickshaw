import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { deliver } from "../tools/deliver.mjs";
import { commit, git, project, write } from "./helpers.mjs";
import { printed } from "./lifecycle-setup.mjs";

const manifest = (version) => JSON.stringify({ name: "tool", version, files: ["lib/"] });

/** A source with its own origin, and an empty repository to deliver to. */
function setUp(t) {
  const source = project(t);
  const base = path.dirname(source);
  git(source, "config", "user.name", "Ann");
  git(source, "config", "user.email", "ann@example.com");
  for (const name of ["origin", "target"]) git(base, "init", "-q", "--bare", "-b", "main", `${name}.git`);
  git(source, "remote", "add", "origin", path.join(base, "origin.git"));
  const target = path.join(base, "target.git");
  const release = (version, files) => {
    write(source, "package.json", manifest(version));
    for (const [file, text] of Object.entries(files)) write(source, file, text);
    commit(source, version);
    git(source, "push", "-q", "origin", "main");
  };
  release("1.0.0", { "README.md": "Read me\n", "lib/a.mjs": "1\n", "lib/old.mjs": "1\n", "test/secret.txt": "x\n" });
  const there = (...args) => git(target, ...args);
  return { source, release, there, run: (push = true) => printed(t, () => deliver({ source, target, push })) };
}

test("a delivery holds exactly the packaged files, one commit and tag for each version", (t) => {
  const { source, release, there, run } = setUp(t);
  assert.match(run(false), /first release there[\s\S]*Nothing has been delivered/);
  assert.equal(there("for-each-ref"), "", "without --push, nothing arrives");
  run();
  assert.deepEqual(there("ls-tree", "-r", "--name-only", "main").split("\n"), ["README.md", "lib/a.mjs", "lib/old.mjs", "package.json"]);
  fs.rmSync(path.join(source, "lib/old.mjs"));
  release("1.1.0", { "lib/a.mjs": "2\n" });
  run();
  assert.deepEqual(there("ls-tree", "-r", "--name-only", "main").split("\n"), ["README.md", "lib/a.mjs", "package.json"]);
  assert.equal(there("show", "main:lib/a.mjs"), "2");
  assert.equal(there("log", "--format=%s", "main"), "Rickshaw 1.1.0\nRickshaw 1.0.0");
  assert.deepEqual(there("tag").split("\n"), ["v1.0.0", "v1.1.0"]);
  assert.equal(there("rev-parse", "v1.1.0"), there("rev-parse", "main"));
});

test("a delivery is refused, and nothing arrives, when it is not a new release of the latest main", (t) => {
  const { source, release, there, run } = setUp(t);
  run();
  const before = there("for-each-ref");
  const refuses = (reason) => {
    assert.throws(() => run(), reason);
    assert.equal(there("for-each-ref"), before);
  };
  refuses(/1\.0\.0 was delivered already/);
  release("0.9.0", {});
  refuses(/1\.0\.0 was delivered already, and this is 0\.9\.0/);
  write(source, "lib/new.mjs", "1\n");
  refuses(/not committed/);
  write(source, "package.json", manifest("1.2.0"));
  commit(source, "not pushed");
  refuses(/not the latest main/);
  git(source, "push", "-q", "origin", "main");
  fs.appendFileSync(path.join(source, ".git/info/exclude"), "lib/private.mjs\n");
  write(source, "lib/private.mjs", "1\n");
  refuses(/not committed: lib\/private\.mjs/);
  fs.rmSync(path.join(source, "lib/private.mjs"));
  // The organization in the settings of the test project is acme.
  release("1.3.0", { "lib/a.mjs": "// see github.com/Acme/tool\n" });
  refuses(/name "acme".*lib\/a\.mjs/);
});
