import assert from "node:assert/strict";
import { test } from "node:test";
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

test("IDs of another tracker are refused", () => {
  assert.throws(() => github().tracker.get("DEE-360"), /not a GitHub issue/);
});
