import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { becomeLead, readLead } from "../lib/lead.mjs";
import { Git } from "../lib/git.mjs";
import { finish, start } from "../lib/lifecycle.mjs";
import { commit, git, planned, rickshaw, rickshawWith, treeOf, write } from "./helpers.mjs";
import { finished, printed, setUp } from "./lifecycle-setup.mjs";

const RECORD = ".git/rickshaw-lead.json";
const as = (session) => (cwd, ...args) => rickshawWith({ CLAUDE_CODE_SESSION_ID: session }, cwd, ...args);
const [ann, bob] = [as("ann"), as("bob")];

/** What an action prints on standard error, with this session's ID in the environment. */
function heard(t, session, action) {
  if (session) process.env.CLAUDE_CODE_SESSION_ID = session;
  const mock = t.mock.method(process.stderr, "write", () => true);
  try {
    printed(t, action);
    return mock.mock.calls.map((call) => call.arguments[0]).join("");
  } finally {
    mock.mock.restore();
    delete process.env.CLAUDE_CODE_SESSION_ID;
  }
}

/** GH-24 is planned, and this session leads it. */
function led(t, session = "ann") {
  const root = planned(t);
  becomeLead(Git.open(root), "GH-24", { CLAUDE_CODE_SESSION_ID: session });
  return root;
}

test("start makes a session the lead, and says whom it replaces and what that one had started", (t) => {
  const { root, seed, context } = setUp(t);
  seed({ title: "Second" });
  seed({ title: "Third" });
  const begin = (session, id, ...more) => {
    const said = heard(t, session, () => start([id, ...more], context()));
    if (more.length === 0) commit(root, `plan ${id}`);
    git(root, "switch", "-q", "main");
    return said;
  };
  assert.equal(begin("ann", "1"), "");
  assert.equal(begin("ann", "2"), "", "one lead can have several items");
  assert.deepEqual(readLead(context().git).items, ["GH-1", "GH-2"]);
  const said = begin("bob", "3");
  assert.match(said, /now the lead\. It replaces another one[\s\S]*GH-1 {2}on GH-1-fix-the-link[\s\S]*GH-2 {2}on GH-2-second/);
  assert.deepEqual(readLead(context().git).items, ["GH-1", "GH-2", "GH-3"]);
  // Back again, with --resume. The item it continues is not named as somebody else's.
  const back = begin("ann", "1", "--resume");
  assert.match(back, /replaces another one[\s\S]*GH-2 [\s\S]*GH-3/);
  assert.doesNotMatch(back, /GH-1 /);
  // An item whose branch was deleted by hand is not open any more.
  git(root, "branch", "-q", "-D", "GH-2-second");
  begin("ann", "1", "--resume");
  assert.deepEqual(readLead(context().git).items, ["GH-1", "GH-3"]);
  assert.equal(git(root, "status", "--porcelain"), "", "the record is not part of the project");
});

test("items that sessions without an ID started are not forgotten either", (t) => {
  const { root, seed, context } = setUp(t);
  for (const title of ["Second", "Third"]) seed({ title });
  const begin = (session, id) => {
    const said = heard(t, session, () => start([id], context()));
    commit(root, `plan ${id}`);
    git(root, "switch", "-q", "main");
    return said;
  };
  assert.equal(begin(null, "1") + begin(null, "2"), "");
  assert.match(begin("ann", "3"), /replaces another one[\s\S]*GH-1 [\s\S]*GH-2 /);
});

test("a start that fails replaces nobody", (t) => {
  const { context, tracker } = setUp(t);
  heard(t, "ann", () => start(["1"], context()));
  const before = readLead(context().git);
  tracker.setStatus("GH-1", "Merged");
  assert.throws(() => heard(t, "bob", () => start(["1", "--resume"], context())));
  assert.deepEqual(readLead(context().git), before);
});

test("a session that was replaced is refused by every command of a lead, in worktrees too, and nothing changes", (t) => {
  const root = led(t);
  assert.equal(ann(root, "part", "24", "1").code, 0);
  const tree = treeOf(root, "GH-24-p1");
  write(root, "../answer.md", "Yes.\n");
  const state = () => [git(root, "for-each-ref"), git(root, "worktree", "list"), fs.readFileSync(path.join(root, RECORD), "utf8")];
  const before = state();
  for (const [cwd, ...args] of [[root, "part", "24", "2"], [root, "stop", "GH-24-p1"], [root, "return", "GH-24-p1", "../answer.md"], [root, "finish", "24"], [tree, "part", "24", "2"], [root, "lead"]]) {
    const { code, err } = bob(cwd, ...args);
    assert.equal(code, 1, args.join(" "));
    assert.match(err, /Another session is the lead here\. It took the lead less than a minute ago, in [\s\S]*GH-24 {2}on GH-24-link[\s\S]*rickshaw lead --take/, args.join(" "));
  }
  assert.deepEqual(state(), before);
  // Looking is always allowed.
  assert.equal(bob(root, "status", "24").code, 0);
});

test("lead --take takes over the work too, and then the first session is refused", (t) => {
  const root = led(t);
  assert.match(ann(root, "lead").out, /This session is the lead[\s\S]*GH-24 {2}on GH-24-link/);
  assert.match(bob(root, "lead", "--take").out, /now the lead\. It replaces another one[\s\S]*Open here:\n {2}GH-24/);
  assert.equal(bob(root, "part", "24", "1").code, 0);
  assert.equal(ann(root, "part", "24", "2").code, 1);
  assert.match(bob(root, "lead", "--take").out, /already/);
});

test("workers go on as before, whoever leads, and never become the lead", (t) => {
  const root = led(t);
  ann(root, "part", "24", "1");
  const tree = treeOf(root, "GH-24-p1");
  write(tree, "a.txt", "a");
  commit(tree, "work");
  // A pasted prompt runs in a session of its own.
  assert.equal(bob(tree, "blocked", "Which one?").code, 0);
  assert.equal(bob(tree, "done").code, 0);
  const started = { CLAUDE_CODE_SESSION_ID: "worker", RICKSHAW_RUN: "x" };
  assert.match(rickshawWith(started, tree, "lead", "--take").err, /worker cannot/);
  becomeLead(Git.open(tree), "GH-24", started);
  assert.equal(readLead(Git.open(root)).session, "ann");
});

test("a tool without session IDs is warned and not refused, and a session with one is refused after it", (t) => {
  const root = led(t);
  const { code, err } = rickshaw(root, "part", "24", "1");
  assert.equal(code, 0, err);
  assert.match(err, /Another session may be the lead here/);
  assert.match(rickshaw(root, "lead").out, /cannot tell whether it is this one/);
  assert.equal(rickshaw(root, "lead", "--take").code, 0);
  assert.equal(rickshaw(root, "part", "24", "2").err, "", "it may be the one that took over");
  assert.equal(ann(root, "part", "24", "3").code, 1);
});

test("without a record, or with a damaged one, everybody can go on", (t) => {
  const root = planned(t);
  assert.match(ann(root, "lead").out, /No session is recorded/);
  assert.equal(ann(root, "part", "24", "1").code, 0);
  for (const text of ["", "[", "null", "{}", '{"session":7,"since":"x","items":[]}']) {
    write(root, RECORD, text);
    assert.equal(bob(root, "lead").code, 0, text);
  }
  assert.equal(bob(root, "part", "24", "2").code, 0);
  assert.match(bob(root, "lead", "--take").out, /now the lead/);
});

test("finish takes the item off the list, so that nobody is told about finished work", (t) => {
  const { root, tracker, context } = finished(t);
  becomeLead(context().git, "GH-1", { CLAUDE_CODE_SESSION_ID: "ann" });
  git(root, "switch", "-q", "main");
  git(root, "merge", "-q", "--no-ff", "-m", "merge", "GH-1-fix-the-link");
  tracker.setStatus("GH-1", "In Review");
  assert.throws(() => heard(t, "bob", () => finish(["1"], context())), /Another session is the lead/);
  assert.equal(tracker.get("GH-1").status, "In Review");
  heard(t, "ann", () => finish(["1"], context()));
  assert.deepEqual(readLead(context().git).items, []);
  assert.deepEqual(fs.readdirSync(path.join(root, ".git")).filter((name) => name.startsWith("rickshaw-lead")), ["rickshaw-lead.json"]);
});
