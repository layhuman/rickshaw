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

const note = (author, text, more = {}) => ({ author, text, created: "2027-01-01", ...more });

test("GitHub: a comment from someone outside the team is marked, and my own never is", () => {
  const { tracker, seed } = github();
  const id = seed({
    title: "Public",
    comments: [
      ...["OWNER", "MEMBER", "COLLABORATOR"].map((association) => note("ana", association, { association })),
      ...["CONTRIBUTOR", "FIRST_TIME_CONTRIBUTOR", "NONE", null, undefined].map((association) => note("eve", `${association}`, { association: association ?? null })),
      note(null, "Deleted account."),
      note("Ben", "Mine.", { association: "NONE" }),
    ],
  });
  const read = tracker.comments(id);
  assert.deepEqual(read.map((comment) => comment.isOutside ?? false), [false, false, false, true, true, true, true, true, true, false]);
  assert.deepEqual(read[0], { author: "ana", created: "2027-01-01", text: "OWNER" });
  assert.deepEqual(read.at(-2), { author: "unknown", created: "2027-01-01", text: "Deleted account.", isOutside: true });
  assert.deepEqual(tracker.openComments()[0].comments, read);
});

test("GitHub: hidden comments are left out, and a comment without a date has none", () => {
  const { tracker, seed } = github();
  const id = seed({ title: "Spam", comments: [note("ana", "Kept.", { created: "" }), note("eve", "Buy this.", { minimized: true })] });
  seed({ title: "Only hidden", comments: [note("eve", "Spam.", { minimized: true })] });
  assert.deepEqual(tracker.comments(id), [{ author: "ana", created: "", text: "Kept." }]);
  assert.deepEqual(tracker.openComments().map((item) => item.id), [id]);
});

test("GitHub: every page of issues and of comments is read", () => {
  const fake = fakeGh({ page: 2 });
  const tracker = githubProjects(SETTINGS, fake.gh);
  const many = Array.from({ length: 250 }, (_, i) => note("ana", `c${i}`));
  fake.add({ title: "Long", column: "Doing", comments: many });
  for (const title of ["Two", "Three", "Four"]) fake.add({ title, column: "Todo", comments: [note("ana", title)] });
  fake.add({ title: "Exactly a page", column: "Todo", comments: many.slice(0, 100) });
  const texts = many.map(({ text }) => text);

  assert.deepEqual(tracker.comments("GH-1").map(({ text }) => text), texts);
  fake.calls.length = 0;
  const found = tracker.openComments();
  assert.deepEqual(found.map((item) => item.id), ["GH-1", "GH-2", "GH-3", "GH-4", "GH-5"]);
  assert.deepEqual(found[0].comments.map(({ text }) => text), texts);
  assert.equal(found[4].comments.length, 100);
  // Three pages of issues, and three of comments for the one issue with more than a page of them.
  assert.equal(fake.calls.filter((args) => args[1] === "graphql").length, 6);
});

test("GitHub: open issues that are not on the board have comments too, without a status", () => {
  const { tracker, seed } = github();
  const id = seed({ title: "A stranger asks", status: null, comments: [note("eve", "@ben why?", { association: "NONE" })] });
  assert.deepEqual(tracker.openComments(), [{ id, title: "A stranger asks", status: null, comments: [{ author: "eve", created: "2027-01-01", text: "@ben why?", isOutside: true }] }]);
});

test("GitHub: a comment goes to gh on standard input, and never to a pull request or a missing number", () => {
  const fake = fakeGh();
  const posted = [];
  const tracker = githubProjects(SETTINGS, (args, input) => {
    if (args[0] === "issue") posted.push({ args, input });
    return fake.gh(args, input);
  });
  fake.add({ title: "Ask", column: "Doing" });
  const number = fake.addPullRequest("GH-1-ask");
  const text = "--help\n@ana `$(x)`?";
  tracker.addComment("GH-1", text);
  assert.deepEqual(posted, [{ args: ["issue", "comment", "1", "-R", "acme/shop", "--body-file", "-"], input: text }]);

  assert.throws(() => tracker.addComment(`GH-${number}`, "Hello"), /is the pull request for the branch GH-1-ask/);
  assert.throws(() => tracker.comments(`GH-${number}`), /is the pull request/);
  assert.throws(() => tracker.addComment("GH-99", "Hello"), /GH-99 does not exist in acme\/shop/);
  assert.throws(() => tracker.comments("GH-99"), /GH-99 does not exist in acme\/shop/);
  assert.equal(posted.length, 1);
});

/** A board with a draft and another repository's issue on top, and issues 1 to `count` below them. */
function board(count) {
  const { tracker, fake } = github();
  for (let i = 1; i <= count; i += 1) fake.add({ title: `n${i}`, column: "Todo" });
  const cards = () => JSON.parse(fake.gh(["project", "item-list", "1", "--owner", "acme", "--limit", "1000", "--format", "json"])).items.map((item) => item.id);
  const writes = () => fake.calls.filter((args) => args.join(" ").includes("mutation"));
  return { tracker, fake, cards, writes };
}

test("GitHub Projects: the card lands directly above or below, counting cards that are not items", () => {
  const { tracker, cards, writes } = board(3);
  assert.deepEqual(cards(), ["cardDraft", "cardOther", "card1", "card2", "card3"]);
  tracker.prioritize("GH-3", { above: "GH-1" });
  assert.deepEqual(cards(), ["cardDraft", "cardOther", "card3", "card1", "card2"]);
  tracker.prioritize("GH-3", { below: "GH-1" });
  assert.deepEqual(cards(), ["cardDraft", "cardOther", "card1", "card3", "card2"]);
  assert.equal(writes().length, 2);
  // Directly there already: nothing is sent.
  assert.deepEqual(tracker.prioritize("GH-3", { below: "GH-1" }), { changed: false });
  assert.deepEqual(tracker.prioritize("GH-3", { above: "GH-2" }), { changed: false });
  assert.equal(writes().length, 2);
});

test("GitHub Projects: a card goes to the top without a card before it", () => {
  const fake = fakeGh();
  fake.add({ title: "a", column: "Todo" });
  fake.add({ title: "b", column: "Todo" });
  // Without the other two cards, as on a board of items only.
  const gh = (args, input) => {
    const answer = fake.gh(args, input);
    return args[1] === "item-list" ? JSON.stringify({ items: JSON.parse(answer).items.filter((item) => /\d$/.test(item.id)) }) : answer;
  };
  const tracker = githubProjects(SETTINGS, gh);
  assert.deepEqual(tracker.prioritize("GH-1", { above: "GH-2" }), { changed: false });
  tracker.prioritize("GH-2", { above: "GH-1" });
  assert.deepEqual(tracker.list().map((item) => item.id), ["GH-2", "GH-1"]);
  assert.ok(!fake.calls.find((args) => args.join(" ").includes("updateProjectV2ItemPosition")).some((arg) => arg.startsWith("after=")));
});

test("GitHub Projects: a card that is not on the board, or archived, is refused", () => {
  const { tracker, fake, writes } = board(1);
  fake.add({ title: "Loose" });
  fake.add({ title: "Old", column: "Live", archived: true });
  for (const [id, side, other] of [["GH-2", "above", "GH-1"], ["GH-1", "below", "GH-2"], ["GH-3", "above", "GH-1"], ["GH-1", "above", "GH-3"]]) {
    const wrong = id === "GH-1" ? other : id;
    assert.throws(() => tracker.prioritize(id, { [side]: other }), { message: new RegExp(`^${wrong} is not on the board, or its card is archived, so nothing was changed\\..*rickshaw move ${wrong} <status>`) });
  }
  assert.equal(writes().length, 0);
});

test("GitHub Projects: a board too long to read whole is left alone", () => {
  const { tracker, writes } = board(998);
  assert.throws(() => tracker.prioritize("GH-3", { above: "GH-1" }), /1000 cards or more.*nothing was changed/);
  assert.equal(writes().length, 0);
});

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
  assert.throws(() => github().tracker.get("WEB-360"), /not a GitHub issue/);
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

/** The problems and warnings of a check, as one text each. */
const wrong = (tracker) => tracker.check().filter(({ level }) => level !== "ok").map(({ level, text, fix }) => `${level}: ${text} | ${fix}`);

test("GitHub's check names what is missing, how to fix it, and only reads", (t) => {
  for (const name of ["GH_TOKEN", "GITHUB_TOKEN"]) {
    const before = process.env[name];
    delete process.env[name];
    t.after(() => (before === undefined ? delete process.env[name] : (process.env[name] = before)));
  }
  const check = (options, settings = {}) => {
    const fake = fakeGh(options);
    const found = wrong(githubProjects({ ...SETTINGS, ...settings }, fake.gh));
    for (const call of fake.calls) assert.match(call.join(" "), /^api (-i user$|graphql -f query=query\()/);
    return found;
  };
  const only = (found, pattern) => {
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0], pattern);
  };
  only(check({ failure: "To get started with GitHub CLI, please run:  gh auth login" }), /^problem: .*sign-in.*\| gh auth login -s project$/);
  // Only a refused sign-in is called one.
  for (const failure of ["error connecting to api.github.com", "HTTP 403: API rate limit exceeded", "x509: certificate signed by unknown authority"]) {
    const found = check({ failure });
    only(found, /^problem: GitHub could not be asked.*\| Solve what this message says/);
    assert.ok(found[0].includes(failure));
  }
  only(check({ scopes: "gist, read:project, repo" }), /^problem: .*permission `project`.*\| gh auth refresh -s project$/);
  only(check({ scopes: "project" }), /^problem: .*permission `repo`.*\| gh auth refresh -s repo$/);
  only(check({ scopes: "gist" }), /^problem: .*\| gh auth refresh -s project,repo$/);
  assert.deepEqual(check({ scopes: "project, public_repo" }), []);
  only(check({ scopes: "" }), /^warning: .*does not say/);
  only(check({ scopes: null }), /^warning: .*does not say/);
  only(check({}, { repo: "acme/typo" }), /^problem: The repository acme\/typo.*tracker\.repo/);
  only(check({}, { project: 9 }), /^problem: Board 9 of acme.*tracker\.project/);
  only(check({}, { owner: "nobody" }), /^problem: Board 1 of nobody.*tracker\.owner/);
  only(check({ permission: "READ" }), /^problem: You may read the issues.*Ask its owner/);
  only(check({ canUpdate: false }), /^problem: You may read board 1.*Ask its owner/);
  only(check({ columns: null }), /^problem: .*no "Status" field.*Add one/);
  const missing = check({ columns: ["Decide", "Todo", "Doing", "Merged", "Dropped"] });
  assert.equal(missing.length, 2);
  assert.match(missing[0], /^problem: .*no column "In Review" for In Review\. It has: Decide.*tracker\.columns/);
  assert.match(missing[1], /no column "Live"/);
  only(check({ columns: ["Decide", "Todo", "Doing", "In Review", "Merged", "Live", "Dropped"] }, { columns: { Staged: "Test" } }), /no column "Test" for Staged/);
  assert.deepEqual(check({ columns: ["Decide", "Todo", "Doing", "In Review", "Merged", "Live", "Dropped"] }), []);

  process.env.GH_TOKEN = "s3cret";
  only(check({ scopes: "repo" }), /\| Give the token in GH_TOKEN the scope project/);
  only(check({ failure: "HTTP 401: Bad credentials" }), /\| Replace the token in GH_TOKEN/);
});

test("GitHub Projects: get and list expose priority, due date and labels when present", () => {
  const { tracker, fake } = github();
  const one = fake.add({ title: "Urgent", column: "Todo", priority: "High", due: "2026-12-30", labels: ["bug", "ui"] });
  const two = fake.add({ title: "Camel due", column: "Doing", assignees: ["ana"], priority: "P1", priorityName: "priority", priorityAsText: true, due: "2027-01-05", dueName: "due date", dueKey: "dueDate" });
  const three = fake.add({ title: "Bad due", column: "Todo", due: "2026-02-31", dueKey: "Due Date" });
  const four = fake.add({ title: "Out of range due", column: "Todo", due: "2026-13-01", dueKey: "Due Date" });
  const loose = fake.add({ title: "Unplaced", labels: ["triage"] });

  const gotOne = tracker.get(`GH-${one}`);
  assert.equal(gotOne.priority, "High");
  assert.equal(gotOne.due, "2026-12-30");
  assert.deepEqual(gotOne.labels, ["bug", "ui"]);

  const gotTwo = tracker.get(`GH-${two}`);
  assert.equal(gotTwo.priority, "P1");
  assert.equal(gotTwo.due, "2027-01-05");
  assert.equal("labels" in gotTwo, false);

  const gotThree = tracker.get(`GH-${three}`);
  assert.equal("priority" in gotThree, false);
  assert.equal("due" in gotThree, false);

  const gotFour = tracker.get(`GH-${four}`);
  assert.equal("due" in gotFour, false);

  const gotLoose = tracker.get(`GH-${loose}`);
  assert.equal(gotLoose.status, null);
  assert.deepEqual(gotLoose.labels, ["triage"]);

  assert.deepEqual(tracker.list(), [
    { id: `GH-${one}`, title: "Urgent", status: "Todo", assignees: [], due: "2026-12-30" },
    { id: `GH-${two}`, title: "Camel due", status: "Doing", assignees: ["ana"], due: "2027-01-05" },
    { id: `GH-${three}`, title: "Bad due", status: "Todo", assignees: [] },
    { id: `GH-${four}`, title: "Out of range due", status: "Todo", assignees: [] },
  ]);
});
