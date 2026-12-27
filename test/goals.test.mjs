import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { checkConfig } from "../lib/config.mjs";
import { add, goals, items, release, show, start } from "../lib/lifecycle.mjs";
import { githubProjects } from "../lib/trackers/github-projects.mjs";
import { youtrack } from "../lib/trackers/youtrack.mjs";
import { fakeGh } from "./fake-gh.mjs";
import { fakeYoutrack } from "./fake-youtrack.mjs";
import { SETTINGS, commit, write } from "./helpers.mjs";
import { branches, printed, setUp } from "./lifecycle-setup.mjs";

/** GH-1 has no goal. GH-2 and GH-3 are goals. The person is ben. */
function withGoals(t) {
  const setup = setUp(t);
  const later = setup.seed({ title: "Later", isGoal: true, due: "2027-05-01" });
  const sooner = setup.seed({ title: "Sooner", isGoal: true, status: "Doing", assignees: ["ben"], due: "2027-02-01" });
  setup.seed({ title: "Host", goal: sooner, status: "Doing", assignees: ["ana"] });
  setup.seed({ title: "Ship", goal: sooner, status: "Live", open: false });
  setup.seed({ title: "Skip", goal: sooner, status: "Dropped", open: false });
  setup.seed({ title: "Plan", goal: sooner, assignees: ["ben"] });
  setup.seed({ title: "Loose", goal: sooner, status: null });
  setup.seed({ title: "Undated", isGoal: true });
  setup.seed({ title: "Over", isGoal: true, status: "Live", open: false });
  const file = path.join(path.dirname(setup.root), "text.md");
  fs.writeFileSync(file, "Text.\n");
  return { ...setup, later, sooner, file };
}

test("goals shows the open goals, nearest due date first, with progress and items", (t) => {
  const { context } = withGoals(t);
  assert.equal(printed(t, () => goals([], context())), [
    "GH-3  Sooner (Doing, due 2027-02-01, 1 of 4 Live)",
    "  GH-4  Host (Doing, ana)",
    "  GH-5  Ship (Live)",
    "  GH-6  Skip (Dropped)",
    "  GH-7  Plan (Todo, ben)",
    "  GH-8  Loose (not on the board)",
    "",
    "GH-2  Later (Todo, due 2027-05-01, no items yet)",
    "",
    "GH-9  Undated (Todo, no items yet)",
    "",
  ].join("\n"));
});

test("goals finds a goal that is not on the board, and says when there are none", (t) => {
  const { seed, context } = setUp(t);
  assert.match(printed(t, () => goals([], context())), /No open goals\..*--as-goal/);
  seed({ title: "Labelled by hand", isGoal: true, status: null });
  assert.equal(printed(t, () => goals([], context())), "GH-2  Labelled by hand (not on the board, no items yet)\n");
  assert.match(printed(t, () => items(["--all"], context())), /Not on the board:\n {2}GH-2 {2}Labelled by hand \(goal\)\n$/);
});

test("items never offers a goal, and items --all groups by goal within each status", (t) => {
  const { context } = withGoals(t);
  assert.equal(printed(t, () => items([], context())), "In progress, yours:\n  none\n\nReady to start, highest priority first:\n  GH-1  Fix the link\n  GH-7  Plan\n");
  assert.equal(printed(t, () => items(["--all"], context())), [
    "Todo:",
    "  Goal GH-3 Sooner:",
    "    GH-7  Plan (ben)",
    "  No goal:",
    "    GH-1  Fix the link",
    "",
    "Doing:",
    "  Goal GH-3 Sooner:",
    "    GH-4  Host (ana)",
    "",
    "Live:",
    "  Goal GH-3 Sooner:",
    "    GH-5  Ship",
    "",
    "Dropped:",
    "  Goal GH-3 Sooner:",
    "    GH-6  Skip",
    "",
    "Not on the board:",
    "  Goal GH-3 Sooner:",
    "    GH-8  Loose",
    "",
  ].join("\n"));
});

test("show names the goal of an item, and says when it is one", (t) => {
  const { context } = withGoals(t);
  assert.match(printed(t, () => show(["7"], context())), /^GH-7 {2}Plan\nStatus: Todo\nAssigned to: ben\nGoal: GH-3 {2}Sooner\n/);
  assert.match(printed(t, () => show(["2"], context())), /^GH-2 {2}Later \(goal\)\nStatus: Todo\nAssigned to: nobody\nDue Date/);
});

test("start refuses a goal, with --resume too, and changes nothing", (t) => {
  const { root, tracker, later, sooner, context } = withGoals(t);
  assert.throws(() => start([later], context()), /GH-2 is a goal, .*rickshaw goals/);
  assert.throws(() => start([sooner, "--resume"], context()), /GH-3 is a goal/);
  assert.equal(tracker.get(later).status, "Todo");
  assert.deepEqual(tracker.get(later).assignees, []);
  assert.deepEqual(branches(root), ["main"]);
});

test("release leaves goals out", (t) => {
  const { root, seed, context } = setUp(t, { status: "Merged" });
  seed({ title: "A goal", isGoal: true, status: "Merged" });
  write(root, "docs/items/GH-1.md", "## Outcome\n\nFixed.\n");
  commit(root, "merge");
  const out = printed(t, () => release(["Live", "HEAD"], context()));
  assert.match(out, /would become Live:\n {2}GH-1/);
  assert.ok(!out.includes("GH-2"), out);
});

test("add --goal links the new item, and creates nothing under what is not an open goal", (t) => {
  const { tracker, file, context } = withGoals(t);
  assert.match(printed(t, () => add(["New", file, "--goal", "2"], context())), /^GH-11 is now Todo\. It belongs to the goal GH-2 {2}Later\.\n$/);
  assert.equal(tracker.get("GH-11").goal.id, "GH-2");
  assert.throws(() => add(["New", file, "--goal", "1"], context()), /GH-1 is not a goal, so nothing was created/);
  assert.throws(() => add(["New", file, "--goal", "10"], context()), /GH-10 is closed, so nothing was created/);
  assert.throws(() => add(["New", file, "--goal", "2", "--as-goal"], context()), /not both/);
  assert.throws(() => tracker.get("GH-12"));
});

test("only maintainers create goals, where a project names them, and everyone may propose an item under one", (t) => {
  const { tracker, file, context } = withGoals(t);
  assert.match(printed(t, () => add(["Out", file, "--as-goal"], context())), /^GH-11 is now Todo\. It is a goal\.\n$/);
  assert.equal(tracker.get("GH-11").isGoal, true);
  const given = (maintainers) => ({ ...context(), config: { ...context().config, maintainers } });
  assert.throws(() => add(["Mine", file, "--as-goal"], given(["ann"])), /Only maintainers may create a goal .* nothing was changed\. Ask one of them: ann\./);
  assert.match(printed(t, () => add(["Mine", file, "--goal", "2"], given(["ann"]))), /^GH-12 is now Decide\. It belongs to the goal GH-2 {2}Later\. Only maintainers accept/);
  assert.match(printed(t, () => add(["Ours", file, "--as-goal"], given(["ben"]))), /It is a goal/);
});

const GITHUB = { owner: "acme", repo: "acme/shop", project: 1 };

test("GitHub: goals are read page by page, and issues of other repositories are not mixed up with ours", () => {
  const fake = fakeGh({ page: 2 });
  const tracker = githubProjects(GITHUB, fake.gh);
  fake.add({ title: "Same number as another repository's", column: "Todo" });
  for (let i = 0; i < 5; i += 1) fake.add({ title: `Goal ${i}`, column: "Todo", labels: ["goal"] });
  fake.add({ title: "In the last one", column: "Todo", parent: 6 });
  const list = tracker.list();
  assert.equal(list.filter((item) => item.isGoal).length, 5);
  assert.equal("goal" in list[0], false);
  assert.equal(list.at(-1).goal, "GH-6");
});

test("GitHub: closed items count towards a goal when their cards are gone", (t) => {
  const fake = fakeGh();
  const tracker = githubProjects(GITHUB, fake.gh);
  const goal = fake.add({ title: "V1", column: "Todo", labels: ["goal"] });
  fake.add({ title: "On the board", column: "Live", state: "CLOSED", stateReason: "COMPLETED", parent: goal });
  fake.add({ title: "Archived", state: "CLOSED", stateReason: "COMPLETED", parent: goal });
  fake.add({ title: "Given up", state: "CLOSED", stateReason: "NOT_PLANNED", parent: goal });
  fake.add({ title: "Open", column: "Todo", parent: goal });
  assert.equal(printed(t, () => goals([], { tracker })), "GH-1  V1 (Todo, 2 of 3 Live)\n  GH-2  On the board (Live)\n  GH-5  Open (Todo)\n  GH-3  Archived (Live)\n  GH-4  Given up (Dropped)\n");
  // The same for a goal that is not on the board itself.
  fake.issues[0].onBoard = false;
  assert.match(printed(t, () => goals([], { tracker })), /^GH-1 {2}V1 \(not on the board, 2 of 3 Live\)/);
  const before = fake.calls.length;
  tracker.unplaced();
  assert.equal(fake.calls.length - before, 3);
});

test("a goal without a place is not listed as an item without a goal", (t) => {
  const { seed, context } = setUp(t);
  const goal = seed({ title: "V1", isGoal: true, status: null });
  seed({ title: "Child", goal, status: null });
  seed({ title: "Alone", status: null });
  assert.match(printed(t, () => items(["--all"], context())), /Not on the board:\n {2}Goal GH-2 V1:\n {4}GH-3 {2}Child\n {2}GH-2 {2}V1 \(goal\)\n {2}No goal:\n {4}GH-4 {2}Alone\n$/);
});

test("a goal that does not exist is refused before anything is created", (t) => {
  const { file, context } = withGoals(t);
  const gh = fakeGh();
  assert.throws(() => add(["New", file, "--goal", "GH-9"], { ...context(), tracker: githubProjects(GITHUB, gh.gh) }), /could not resolve|does not exist/i);
  assert.equal(gh.issues.length, 0);
  const yt = fakeYoutrack();
  const given = { config: { ...context().config, tracker: YOUTRACK }, tracker: youtrack(YOUTRACK, yt.send) };
  assert.throws(() => add(["New", file, "--goal", "WEB-9"], given), /WEB-9 does not exist/);
  assert.equal(yt.issues.length, 0);
});

test("GitHub: the label is created only where it is missing", () => {
  for (const repoLabels of [["bug"], ["bug", "goals"], ["Goal"]]) {
    const fake = fakeGh({ repoLabels: [...repoLabels] });
    const tracker = githubProjects(GITHUB, fake.gh);
    assert.equal(tracker.get(tracker.create({ title: "x", body: "y", status: "Todo", isGoal: true })).isGoal, true);
    assert.equal(tracker.list()[0].isGoal, true);
    assert.equal(fake.calls.some((call) => call.slice(0, 2).join(" ") === "label create"), repoLabels[0] === "bug");
  }
});

test("an item that could not be linked is named, so that nobody creates it twice", () => {
  const gh = fakeGh({ linkFailure: "no permission" });
  gh.add({ title: "Goal", column: "Todo", labels: ["goal"] });
  assert.throws(() => githubProjects(GITHUB, gh.gh).create({ title: "x", body: "y", status: "Todo", goal: "GH-1" }), /GH-2 was created as Todo.*Do not create it again\. Make it a sub-issue of GH-1.*no permission/);
  assert.equal(gh.issues[1].column, "Todo");

  const yt = fakeYoutrack({ linkFails: true });
  yt.add({ title: "Goal", type: "Goal" });
  assert.throws(() => youtrack(YOUTRACK, yt.send).create({ title: "x", body: "y", status: "Todo", goal: "WEB-1" }), /WEB-2 was created as Todo.*Do not create it again\. Make it a subtask of WEB-1/);
});

const YOUTRACK = { type: "youtrack", url: "https://acme.youtrack.cloud", project: "WEB", columns: { Todo: "Open", Decide: "On hold", Doing: "In Progress", Live: "Done", Dropped: "Canceled" } };

test("YouTrack: without the type for goals nothing is created, and the message names the types there are", () => {
  for (const [types, pattern] of [[["Task", "Epic"], /WEB has no type "Goal" for goals\. It has: Task, Epic\..*tracker\.goalType/], [null, /no "Type" field/]]) {
    const fake = fakeYoutrack({ types });
    assert.throws(() => youtrack(YOUTRACK, fake.send).create({ title: "x", body: "y", status: "Todo", isGoal: true }), pattern);
    assert.equal(fake.issues.length, 0);
    // Goals are optional, so doctor is silent about it.
    assert.deepEqual(youtrack(YOUTRACK, fake.send).check().filter(({ level }) => level !== "ok"), []);
  }
});

test("YouTrack: goalType names another type, and doctor says when it is missing", () => {
  const fake = fakeYoutrack({ types: ["Task", "Epic"] });
  const tracker = youtrack({ ...YOUTRACK, goalType: "epic" }, fake.send);
  const id = tracker.create({ title: "x", body: "y", status: "Todo", isGoal: true });
  assert.equal(fake.issues[0].type, "Epic");
  assert.equal(tracker.get(id).isGoal, true);
  assert.deepEqual(tracker.check().filter(({ level }) => level !== "ok"), []);
  const [problem] = youtrack({ ...YOUTRACK, goalType: "Outcome" }, fake.send).check().filter(({ level }) => level !== "ok");
  assert.match(problem.text, /no type "Outcome" for goals\. It has: Task, Epic/);
});

test("goalType must be a name, and is only for YouTrack", () => {
  const settings = (goalType) => ({ ...SETTINGS, tracker: { ...YOUTRACK, goalType } });
  assert.equal(checkConfig(settings("Epic")).tracker.goalType, "Epic");
  for (const goalType of ["", " ", 1, null, ["Epic"]]) assert.throws(() => checkConfig(settings(goalType)), /"tracker\.goalType" must be the name/);
  assert.throws(() => checkConfig({ ...SETTINGS, tracker: { type: "github-projects", ...GITHUB, goalType: "Epic" } }), /"tracker\.goalType" is only for YouTrack/);
});
