import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "../lib/run.mjs";
import { githubProjects } from "../lib/trackers/github-projects.mjs";
import { fakeGh } from "./fake-gh.mjs";
import { fakeTracker } from "./fake-tracker.mjs";
import { trackerContract } from "./tracker-contract.mjs";

const SETTINGS = { owner: "acme", repo: "acme/shop", project: 1 };

function github(columns = {}) {
  const fake = fakeGh();
  return {
    fake,
    tracker: githubProjects({ ...SETTINGS, columns }, fake.gh),
    seed: ({ status = "Todo", open = true, ...issue }) => `GH-${fake.add({ ...issue, column: status && (columns[status] ?? status), state: open ? "OPEN" : "CLOSED" })}`,
    rival: (id, login) => fake.issues[Number(id.slice(3)) - 1].assignees.push(login),
  };
}

const RENAMED = { "In Review": "Done (not deployed)", Merged: "Staged", Staged: "Merged" };

trackerContract("fake tracker", fakeTracker);
trackerContract("GitHub Projects", github);
trackerContract("GitHub Projects with renamed columns", () => github(RENAMED));

test("a column that the project uses for another status is not taken for its own name", () => {
  const { tracker, fake } = github({ Merged: "Staged" });
  const number = fake.add({ title: "x", column: "Staged" });
  assert.equal(tracker.get(`GH-${number}`).status, "Merged");
});

test("a missing column is reported with the ones that exist, and nothing changes", () => {
  const fake = fakeGh({ columns: ["Todo", "Done"] });
  const tracker = githubProjects(SETTINGS, fake.gh);
  fake.add({ title: "x", column: "Todo" });
  assert.throws(() => tracker.setStatus("GH-1", "In Review"), /no column "In Review".*Todo, Done/s);
  assert.equal(fake.issues[0].column, "Todo");
});

test("a board without Staged is told that the project may not need it, and other columns are not", () => {
  const fake = fakeGh({ columns: ["Todo", "Merged", "Live"] });
  const tracker = githubProjects(SETTINGS, fake.gh);
  fake.add({ title: "x", column: "Merged" });
  assert.throws(() => tracker.setStatus("GH-1", "Staged"), {
    message: 'The board has no column "Staged" for Staged. It has: Todo, Merged, Live. Set "tracker.columns" in .rickshaw/project.json. A project without a test environment does not need Staged: its items go from Merged straight to Live, with `rickshaw release Live <commit>`.',
  });
  assert.equal(fake.issues[0].column, "Merged");
  for (const status of ["Decide", "Doing", "In Review", "Dropped"]) {
    assert.throws(() => tracker.setStatus("GH-1", status), { message: `The board has no column "${status}" for ${status}. It has: Todo, Merged, Live. Set "tracker.columns" in .rickshaw/project.json.` });
  }
});

test("an issue that could not be put on the board is named, so that nobody creates it twice", () => {
  const fake = fakeGh({ columns: ["Doing"] });
  const tracker = githubProjects(SETTINGS, fake.gh);
  assert.throws(() => tracker.create({ title: "x", body: "y", status: "Todo" }), /GH-1 was created.*Do not create it again.*rickshaw move GH-1 Todo.*no column "Todo"/s);
});

test("IDs of another tracker are refused", () => {
  assert.throws(() => github().tracker.get("DEE-360"), /not a GitHub issue/);
});

test("the number of a pull request is explained, and so is one that does not exist", () => {
  const { tracker, fake } = github();
  const number = fake.addPullRequest("GH-34-fix-the-link");
  assert.throws(() => tracker.get(`GH-${number}`), /not an item: number 1 is the pull request for the branch GH-34-fix-the-link/);
  assert.throws(() => tracker.setStatus(`GH-${number}`, "Doing"), /is the pull request/);
  assert.throws(() => tracker.get("GH-99"), /GH-99 does not exist in acme\/shop/);
});

test("a failed command is shown without the rest of a long argument", () => {
  assert.throws(() => run(process.execPath, ["-e", "process.exit(1)\n// secondLine"]), (error) => /process\.exit\(1\) \.\.\./.test(error.message) && !error.message.split("failed:")[0].includes("secondLine"));
});
