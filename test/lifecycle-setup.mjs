import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "../lib/config.mjs";
import { Git } from "../lib/git.mjs";
import { start } from "../lib/lifecycle.mjs";
import { fakeTracker } from "./fake-tracker.mjs";
import { commit, git, project } from "./helpers.mjs";

export const FILE = "docs/items/GH-1.md";

export function setUp(t, item = {}) {
  const root = project(t);
  const fake = fakeTracker();
  fake.seed({ title: "Fix the link", body: "Broken.", ...item });
  const context = () => ({ git: Git.open(root), config: loadConfig(root), tracker: fake.tracker, mergedPullRequest: () => [] });
  return { root, ...fake, context };
}

/** Starts GH-1 and commits a finished item file. */
export function finished(t) {
  const setup = setUp(t);
  start(["1"], setup.context());
  const file = path.join(setup.root, FILE);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nFixed.\n"));
  commit(setup.root, "GH-1 fix the link");
  return setup;
}

export const branches = (root) => git(root, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n");

/** Runs the commands that a message suggests, as the person would. */
export function follow(root, message) {
  const commands = message.split("\n").filter((line) => line.startsWith("  git "));
  assert.ok(commands.length > 0, message);
  for (const line of commands) git(root, ...line.trim().match(/"[^"]*"|\S+/g).slice(1).map((word) => word.replaceAll('"', "")));
}

/** What a command prints. */
export function printed(t, action) {
  const mock = t.mock.method(process.stdout, "write", () => true);
  try {
    action();
    return mock.mock.calls.map((call) => call.arguments[0]).join("");
  } finally {
    mock.mock.restore();
  }
}
