import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { add, finish, items, move, release, show, start } from "../lib/lifecycle.mjs";
import { commit, git, write } from "./helpers.mjs";
import { FILE, branches, printed, setUp } from "./lifecycle-setup.mjs";

test("a project's hook that fails after a switch is reported, and does not stop start, --resume or finish", (t) => {
  const { root, tracker, context } = setUp(t);
  const hook = path.join(root, ".git/hooks/post-checkout");
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  fs.writeFileSync(hook, "#!/bin/sh\necho hook broke >&2\nexit 1\n", { mode: 0o755 });
  const branch = "GH-1-fix-the-link";
  const reports = (command, at) => {
    const mock = t.mock.method(process.stderr, "write", () => true);
    command();
    const said = mock.mock.calls.map((call) => call.arguments[0]).join("");
    mock.mock.restore();
    assert.match(said, /is on [\s\S]*hook broke/);
    assert.equal(git(root, "branch", "--show-current"), at);
  };
  reports(() => start(["1"], context()), branch);
  assert.equal(tracker.get("GH-1").status, "Doing");
  const file = path.join(root, FILE);
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("## Outcome\n", "## Outcome\n\nFixed.\n"));
  commit(root, "GH-1 fix the link");
  git(root, "-c", "core.hooksPath=none", "switch", "-q", "main");
  reports(() => start(["1", "--resume"], context()), branch);
  git(root, "update-ref", "refs/heads/main", branch);
  reports(() => finish(["1"], context()), "main");
  assert.deepEqual(branches(root), ["main"]);
});

test("move accepts only known statuses", (t) => {
  const { tracker, context } = setUp(t);
  move(["1", "in", "review"], context());
  assert.equal(tracker.get("GH-1").status, "In Review");
  assert.throws(() => move(["1", "Done"], context()), /not a status/);
});

test("add creates an item from a file, and refuses what a reader could not use", (t) => {
  const { root, tracker, context } = setUp(t);
  const file = path.join(root, "text.md");
  fs.writeFileSync(file, "It breaks.\n");
  assert.match(printed(t, () => add(["Second", file], context())), /GH-2 is now Todo/);
  assert.match(printed(t, () => add(["Which one?", file, "--status", "decide"], context())), /GH-3 is now Decide/);
  assert.equal(tracker.get("GH-2").body, "It breaks.\n");
  fs.writeFileSync(file, " \n");
  assert.throws(() => add(["Third", file], context()), /empty/);
  assert.throws(() => add(["Third", "no-such-file"], context()), /Cannot read/);
  assert.throws(() => add(["Third"], context()), /title and a file/);
  assert.throws(() => add(["Third", file, "--status", "Live"], context()), /Todo or Decide/);
  assert.equal(tracker.list().length, 3);
});

test("items --all shows every status and what is not on the board, and show prints one item", (t) => {
  const { seed, context } = setUp(t, { assignees: ["ana"] });
  seed({ title: "Old", status: "Live", open: false });
  seed({ title: "Loose", status: null });
  const out = printed(t, () => items(["--all"], context()));
  assert.equal(out, "Todo:\n  GH-1  Fix the link (ana)\n\nLive:\n  GH-2  Old\n\nNot on the board:\n  GH-3  Loose\n");
  assert.match(printed(t, () => show(["1"], context())), /GH-1 {2}Fix the link\nStatus: Todo\nAssigned to: ana\nhttps:.*\n\nBroken\./);
});

test("show prints priority, due date and labels when present, and items adds due dates", (t) => {
  const { seed, context } = setUp(t, { assignees: ["ben"], status: "Doing", due: "2026-12-30", priority: "Critical", labels: ["bug", "checkout"] });
  seed({ title: "Due soon", status: "Todo", due: "2027-01-04" });
  seed({ title: "No deadline", status: "Todo" });
  assert.equal(
    printed(t, () => items([], context())),
    "In progress, yours:\n  GH-1  Fix the link (Doing, due 2026-12-30)\n\nReady to start, highest priority first:\n  GH-2  Due soon (due 2027-01-04)\n  GH-3  No deadline\n",
  );
  assert.equal(
    printed(t, () => items(["--all"], context())),
    "Todo:\n  GH-2  Due soon (due 2027-01-04)\n  GH-3  No deadline\n\nDoing:\n  GH-1  Fix the link (ben, due 2026-12-30)\n",
  );
  assert.equal(
    printed(t, () => show(["1"], context())),
    "GH-1  Fix the link\nStatus: Doing\nAssigned to: ben\nPriority: Critical\nDue Date: 2026-12-30\nLabels: bug, checkout\nhttps://tracker.example/GH-1\n\nBroken.\n",
  );
  assert.equal(
    printed(t, () => show(["3"], context())),
    "GH-3  No deadline\nStatus: Todo\nAssigned to: nobody\nhttps://tracker.example/GH-3\n\n(no text)\n",
  );
});

test("release finds the items a commit contains, and changes them only with --yes", (t) => {
  const { root, tracker, seed, context } = setUp(t, { status: "Merged" });
  seed({ title: "Later", status: "Merged" });
  seed({ title: "Old way", status: "Merged" });
  seed({ title: "Staged before", status: "Staged" });
  seed({ title: "Not finished", status: "In Review" });
  seed({ title: "Next", status: "Todo" });
  const done = (number) => write(root, `docs/items/GH-${number}.md`, "## Outcome\n\nFixed.\n");
  for (const number of [1, 4, 5]) done(number);
  write(root, "docs/items/GH-3.md", "## Outcome\n");
  commit(root, "first");
  const deployed = git(root, "rev-parse", "HEAD");
  done(2);
  commit(root, "second");

  const statuses = () => tracker.list().map((item) => item.status).join(" ");
  const before = statuses();
  const plan = printed(t, () => assert.equal(release(["staged", deployed], context()), undefined, "the result would become the exit code"));
  assert.match(plan, /would become Staged:\n {2}GH-1 .*\n\nMerged later.*\n {2}GH-2 .*\n\nCannot tell.*\n {2}GH-3 .*\n\nIn it, but still In Review.*\n {2}GH-5 .*\n\nNothing has been changed/);
  assert.equal(statuses(), before);

  printed(t, () => release(["Staged", deployed, "--yes"], context()));
  assert.equal(statuses(), "Staged Merged Merged Staged In Review Todo");
  printed(t, () => release(["Live", deployed, "--yes"], context()));
  assert.equal(statuses(), "Live Merged Merged Live In Review Todo");
  assert.equal(tracker.get("GH-1").open, false);
  assert.match(printed(t, () => release(["Live", deployed, "--yes"], context())), /No item in/);

  assert.throws(() => release(["Merged", deployed], context()), /Name the status/);
  assert.throws(() => release(["Live"], context()), /Name the status/);
  assert.throws(() => release(["Live", "nothing"], context()), /no commit/);
  const shared = context();
  shared.config.tracker.columns = { Merged: "Staged" };
  assert.throws(() => release(["Staged", deployed], shared), /same column/);
});
