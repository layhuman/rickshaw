import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkConfig } from "../lib/config.mjs";
import { youtrack } from "../lib/trackers/youtrack.mjs";
import { STATES, fakeYoutrack } from "./fake-youtrack.mjs";
import { SETTINGS, project, rickshaw } from "./helpers.mjs";
import { trackerContract } from "./tracker-contract.mjs";

const COLUMNS = { Decide: "On hold", Todo: "Open", Doing: "In Progress", Live: "Done", Dropped: "Canceled" };
const TRACKER = { type: "youtrack", url: "https://acme.youtrack.cloud", project: "WEB", columns: COLUMNS };

function make(options) {
  const fake = fakeYoutrack(options);
  const toTimestamp = (created) => (typeof created === "string" && /^\d{4}-\d{2}-\d{2}$/.test(created) ? Date.parse(`${created}T00:00:00Z`) : created);
  return {
    fake,
    tracker: youtrack(TRACKER, fake.send),
    seed: ({ status = "Todo", assignees = [], open, comments, ...issue }) =>
      fake.add({
        ...issue,
        state: status === null ? "Backlog" : (COLUMNS[status] ?? status),
        assignee: assignees[0] ?? null,
        ...(comments ? { comments: comments.map((comment) => ({ ...comment, ...(comment.created !== undefined ? { created: toTimestamp(comment.created) } : {}) })) } : {}),
      }),
    rival: (id, login) => void (fake.issues.find((issue) => issue.id === id).assignee = login),
  };
}

trackerContract("YouTrack", make, { hasLoose: false, hasComments: true, hasMessaging: true });

test("YouTrack: a comment is posted to the item, and refused for one that is not there", () => {
  const { tracker, seed, fake } = make();
  const id = seed({ title: "x" });
  tracker.addComment(id, "Hello");
  assert.deepEqual(fake.calls, [["POST", "issues/WEB-1/comments?fields=id", { text: "Hello" }]]);
  assert.throws(() => tracker.addComment("GH-1", "Hello"), /IDs here look like WEB-24/);
  assert.equal(fake.calls.length, 1);
  assert.throws(() => tracker.addComment("WEB-9", "Hello"), { message: "WEB-9 does not exist, or you may not see it." });
});

test("YouTrack: the comments of open items are read over more than one page, without the deleted ones, oldest first", () => {
  const { tracker, fake } = make();
  const day = (n) => Date.UTC(2026, 11, n);
  for (let i = 1; i <= 205; i += 1) fake.add({ title: `n${i}`, comments: [{ author: "ana", created: day(1), text: `c${i}` }] });
  fake.add({ title: "Closed", state: "Done", comments: [{ author: "ana", created: day(1), text: "Done." }] });
  fake.add({ title: "All deleted", comments: [{ author: "ana", created: day(1), text: "Gone.", deleted: true }] });
  fake.add({
    title: "Mixed",
    state: "On hold",
    comments: [
      { author: "ben", created: day(30), text: "Second." },
      { author: "ana", created: day(29), text: "First." },
      { author: "ana", created: day(28), text: "Gone.", deleted: true },
    ],
  });
  const found = tracker.openComments();
  assert.equal(found.length, 206);
  assert.deepEqual(found[204].comments, [{ author: "ana", created: "2026-12-01", text: "c205" }]);
  assert.deepEqual(found.at(-1), {
    id: "WEB-208",
    title: "Mixed",
    status: "Decide",
    comments: [
      { author: "ana", created: "2026-12-29", text: "First." },
      { author: "ben", created: "2026-12-30", text: "Second." },
    ],
  });
  const asked = fake.calls.map(([method, path]) => [method, new URL(path, "https://x/").searchParams]);
  assert.deepEqual(asked.map(([method, params]) => [method, params.get("query"), params.get("$skip")]), [
    ["GET", "project: {WEB} #Unresolved has: comments sort by: {issue id} asc", "0"],
    ["GET", "project: {WEB} #Unresolved has: comments sort by: {issue id} asc", "200"],
  ]);
});

test("YouTrack: a question and its answer reach the other account", () => {
  const { tracker: ben, seed, fake } = make();
  const ana = youtrack(TRACKER, fake.sendAs("ana"));
  const id = seed({ title: "x" });
  ben.addComment(id, "@ana which one?");
  ana.addComment(id, "@ben the new one.");
  assert.deepEqual([ben.me(), ana.me()], ["ben", "ana"]);
  assert.deepEqual(ana.openComments()[0].comments.map(({ author, text }) => [author, text]), [["ben", "@ana which one?"], ["ana", "@ben the new one."]]);
});


test("the stand-in for YouTrack returns only what a request asks for, as the real server does", () => {
  const { fake, seed } = make();
  const id = seed({ title: "x", assignees: ["ana"] });
  const ask = (path) => JSON.parse(fake.send("GET", path).text);
  assert.deepEqual(ask(`issues/${id}?fields=idReadable`), { $type: "Entity", idReadable: id });
  const { customFields } = ask(`issues/${id}?fields=customFields(name,value(login))`);
  assert.deepEqual(customFields.find(({ name }) => name === "Assignee"), { $type: "SingleUserIssueCustomField", name: "Assignee", value: { $type: "Entity", login: "ana" } });
  assert.deepEqual(customFields.find(({ name }) => name === "State").value, { $type: "Entity" });
  assert.ok(customFields.length > 3);
});

test("YouTrack: the order is priority first, then age, over more than one page", () => {
  const { tracker, fake } = make();
  for (let i = 1; i <= 205; i += 1) fake.add({ title: `n${i}`, priority: i === 203 ? "Critical" : "Normal" });
  const ids = tracker.list().map((item) => item.id);
  assert.equal(ids.length, 205);
  assert.deepEqual([...ids.slice(0, 3), ids.at(-1)], ["WEB-203", "WEB-1", "WEB-2", "WEB-205"]);
});

/** Items with the given priorities, and what the stand-in was asked to write. */
function ranked(priorities, options) {
  const { tracker, fake } = make(options);
  priorities.forEach((priority, i) => fake.add({ title: `n${i + 1}`, priority }));
  const writes = () => fake.calls.filter(([method]) => method === "POST");
  const values = () => fake.issues.map((issue) => issue.priority);
  return { tracker, fake, writes, values };
}

test("YouTrack: ordering writes only the named item, and changes its priority no more than needed", () => {
  for (const [priorities, id, side, other, value] of [
    // The other item's value, where the numbers then give the order.
    [["Minor", "Major"], "WEB-1", "above", "WEB-2", "Major"],
    [["Major", "Critical"], "WEB-2", "below", "WEB-1", "Major"],
    // Otherwise the nearest value beyond it.
    [["Major", "Minor"], "WEB-2", "above", "WEB-1", "Critical"],
    [["Critical", "Major"], "WEB-1", "below", "WEB-2", "Normal"],
    // No value comes after every value.
    [["Major", null], "WEB-2", "above", "WEB-1", "Critical"],
    [[null, null], "WEB-2", "above", "WEB-1", "Minor"],
  ]) {
    const { tracker, writes, values } = ranked(priorities);
    assert.deepEqual(tracker.prioritize(id, { [side]: other }), { changed: true, priority: value }, `${priorities}: ${id} ${side} ${other}`);
    assert.deepEqual(writes(), [["POST", `issues/${id}?fields=idReadable`, { customFields: [{ name: "Priority", $type: "SingleEnumIssueCustomField", value: { name: value } }] }]]);
    const order = tracker.list().map((item) => item.id);
    assert.equal(order.indexOf(id) < order.indexOf(other), side === "above");
    assert.equal(values()[Number(other.slice(4)) - 1], priorities[Number(other.slice(4)) - 1]);
  }
});

test("YouTrack: an item that is on the wanted side keeps its priority", () => {
  const { tracker, writes } = ranked(["Critical", "Minor", "Minor"]);
  assert.deepEqual(tracker.prioritize("WEB-1", { above: "WEB-3" }), { changed: false, priority: "Critical" });
  assert.deepEqual(tracker.prioritize("WEB-3", { below: "WEB-2" }), { changed: false, priority: "Minor" });
  assert.equal(writes().length, 0);
});

test("YouTrack: archived priorities are not set", () => {
  const priorities = [["Critical"], ["Major", true], ["Normal"]];
  const { tracker, values } = ranked(["Normal", "Major"], { priorities });
  assert.deepEqual(tracker.prioritize("WEB-1", { above: "WEB-2" }), { changed: true, priority: "Critical" });
  assert.deepEqual(values(), ["Critical", "Major"]);
});

test("YouTrack: where no priority gives the order, nothing changes, and the reason is said", () => {
  for (const [priorities, id, side, other, why] of [
    [["Show-stopper", "Show-stopper"], "WEB-2", "above", "WEB-1", /WEB-1 is Show-stopper, no value of "Priority" is higher/],
    [["Minor", "Minor"], "WEB-1", "below", "WEB-2", /WEB-2 is Minor, no value of "Priority" is lower/],
    [["Minor", null], "WEB-1", "below", "WEB-2", /WEB-2 has no priority, which comes after every value/],
  ]) {
    const { tracker, writes } = ranked(priorities);
    assert.throws(() => tracker.prioritize(id, { [side]: other }), (error) => /so nothing was changed/.test(error.message) && why.test(error.message) && /rickshaw prioritize/.test(error.message));
    assert.equal(writes().length, 0);
  }
});

test("YouTrack: without a Priority field for one value from a list, nothing changes", () => {
  // No such field in the project, or one of another type.
  for (const options of [{ priorities: null }, { priorityType: "StateProjectCustomField" }]) {
    const { tracker, writes } = ranked(["Minor", "Major"], options);
    assert.throws(() => tracker.prioritize("WEB-1", { above: "WEB-2" }), /no "Priority" field with a single value from a list, so nothing was changed\. Add one/);
    assert.equal(writes().length, 0);
  }
  // The issue's field takes several values, or is a state. Both directions, so one of them is in order by the numbers alone.
  for (const options of [{ priorityIssueType: "MultiEnumIssueCustomField" }, { priorityType: "StateProjectCustomField", priorityIssueType: "StateIssueCustomField" }]) {
    const { tracker, writes } = ranked(["Minor", "Major"], options);
    for (const [id, other] of [["WEB-1", "WEB-2"], ["WEB-2", "WEB-1"]]) {
      assert.throws(() => tracker.prioritize(id, { above: other }), new RegExp(`${id} has no "Priority" field with a single value from a list, so nothing was changed\\. Check the field`));
    }
    assert.equal(writes().length, 0);
  }
  // An issue without the field is refused, even where the numbers alone give the wanted order.
  for (const [other, side] of [[null, "above"], ["Major", "below"]]) {
    const { tracker, fake, writes } = ranked([false, other]);
    assert.throws(() => tracker.prioritize("WEB-1", { [side]: "WEB-2" }), /WEB-1 has no "Priority" field.*Check the field/);
    assert.equal(writes().length, 0);
    assert.equal(fake.issues[0].priority, false);
  }
});

test("YouTrack: where the values of Priority cannot be read, nothing changes", () => {
  const { tracker, writes } = ranked(["Minor", "Major"], { priorityBundle: false });
  assert.throws(() => tracker.prioritize("WEB-1", { above: "WEB-2" }), /values of "Priority" in WEB cannot be read, so nothing was changed\. Ask its owner/);
  assert.equal(writes().length, 0);
});

test("YouTrack: claiming never pushes out someone who was faster", () => {
  const { tracker, seed } = make();
  const id = seed({ title: "x", assignees: ["ana"] });
  assert.throws(() => tracker.claim(id), /ana has just claimed WEB-1/);
  assert.deepEqual(tracker.get(id).assignees, ["ana"]);
});

test("YouTrack: a state that is missing, archived, or resolved at the wrong time changes nothing", () => {
  const without = make({ states: STATES.filter(([name]) => name !== "Staged") });
  without.seed({ title: "x" });
  assert.throws(() => without.tracker.setStatus("WEB-1", "Staged"), /no state "Staged" for Staged\. It has: Open.*Backlog\. Set/);
  assert.throws(() => youtrack({ ...TRACKER, columns: { Todo: "Old" } }, without.fake.send).setStatus("WEB-1", "Todo"), /no state "Old"/);

  const wrong = make({ states: [["Open"], ["Merged", true], ["Done", false]] });
  wrong.seed({ title: "x" });
  assert.throws(() => wrong.tracker.setStatus("WEB-1", "Merged"), /"Merged" counts as resolved/);
  assert.throws(() => wrong.tracker.setStatus("WEB-1", "Live"), /"Done" does not count as resolved/);
  assert.throws(() => make({ stateType: "StateMachineProjectCustomField" }).tracker.create({ title: "x", body: "y", status: "Todo" }), /run by a workflow/);
  assert.equal(without.fake.issues[0].state, "Open");
  for (const { fake } of [without, wrong]) assert.ok(fake.calls.every(([method]) => method === "GET"));
});

test("YouTrack: a project without Staged is told that it may not need it, and other states are not", () => {
  const { tracker, seed, fake } = make({ states: [["Open"], ["Merged"]] });
  seed({ title: "x" });
  assert.throws(() => tracker.setStatus("WEB-1", "Staged"), {
    message: 'WEB has no state "Staged" for Staged. It has: Open, Merged. Set "tracker.columns" in .rickshaw/project.json. A project without a test environment does not need Staged: its items go from Merged straight to Live, with `rickshaw release Live <commit>`.',
  });
  for (const status of ["Decide", "Doing", "In Review", "Live", "Dropped"]) {
    assert.throws(() => tracker.setStatus("WEB-1", status), { message: `WEB has no state "${COLUMNS[status] ?? status}" for ${status}. It has: Open, Merged. Set "tracker.columns" in .rickshaw/project.json.` });
  }
  assert.equal(fake.issues[0].state, "Open");
});

test("YouTrack: errors say what to do", () => {
  const answering = (status, text = "") => youtrack(TRACKER, () => ({ status, text }));
  assert.throws(() => make().tracker.get("GH-1"), /IDs here look like WEB-24/);
  assert.throws(() => make().tracker.get("WEB-9"), /does not exist, or you may not see it/);
  assert.throws(() => answering(401).me(), /does not accept the token in YOUTRACK_TOKEN/);
  assert.throws(() => answering(0, "no route").me(), /could not be reached: no route/);
  assert.throws(() => answering(403, '{"error":"Forbidden","error_description":"No permission"}').me(), /\(403\): No permission/);
  assert.throws(() => answering(502, "<html>").me(), /\(502\): <html>/);
});

test("YouTrack: a token goes only to an address its owner can trust", (t) => {
  const check = (url) => checkConfig({ ...SETTINGS, tracker: { ...TRACKER, url } });
  assert.equal(check("https://acme.youtrack.cloud").tracker.project, "WEB");
  for (const url of [undefined, "http://acme.youtrack.cloud", "https://youtrack.cloud.evil.com", "https://evil.com/.youtrack.cloud", "https://a@evil.com", "https://acme.youtrack.cloud/"]) {
    assert.throws(() => check(url), /tracker\.url/, String(url));
  }
  process.env.YOUTRACK_URL = "https://tracker.acme.com/youtrack";
  t.after(() => delete process.env.YOUTRACK_URL);
  assert.ok(check("https://tracker.acme.com/youtrack"));
  assert.throws(() => check("https://other.acme.com/youtrack"), /tracker\.url/);
});

test("YouTrack: commands use the project's key for short IDs, and say when the token is missing", (t) => {
  const root = project(t, { tracker: TRACKER });
  assert.match(rickshaw(root, "status", "24").err, /WEB-24 has no branch here/);
  assert.match(rickshaw(root, "items").err, /YOUTRACK_TOKEN is not set/);
});

test("YouTrack: a token with a line break or a space is refused, and never shown", (t) => {
  t.after(() => delete process.env.YOUTRACK_TOKEN);
  for (const token of ["perm-s3cret\nhalf", "perm-s3cret half", "perm-s3crét"]) {
    process.env.YOUTRACK_TOKEN = token;
    assert.throws(() => youtrack(TRACKER), (error) => /YOUTRACK_TOKEN has a space, a line break/.test(error.message) && !/perm-|half/.test(error.message));
  }
  process.env.YOUTRACK_TOKEN = "perm-abc.def=\r\n";
  assert.ok(youtrack(TRACKER));
});

test("a request carries the token from the environment, and does not follow redirects", async (t) => {
  const seen = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      seen.push([request.method, request.url, request.headers.authorization, body]);
      if (request.url === "/moved") response.writeHead(302, { Location: "/elsewhere" });
      else response.writeHead(201);
      response.end("done é");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const ask = (path, body, token = "s3cret") =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, [fileURLToPath(new URL("../lib/trackers/request.mjs", import.meta.url))], { env: { ...process.env, TEST_TOKEN: token } });
      let out = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.on("close", () => resolve(JSON.parse(out)));
      child.stdin.end(JSON.stringify({ url: `http://127.0.0.1:${server.address().port}${path}`, method: "POST", body, tokenVariable: "TEST_TOKEN" }));
    });
  assert.deepEqual(await ask("/x", { a: "é" }), { status: 201, text: "done é" });
  assert.deepEqual(seen, [["POST", "/x", "Bearer s3cret", '{"a":"é"}']]);
  assert.equal((await ask("/moved")).status, 0);
  assert.equal(seen.length, 2);
  // White space around the token is not sent. An invalid token is not sent either, and not shown.
  for (const token of ["\ns3cret", "\r\ns3cret\r\n", " s3cret\t"]) assert.equal((await ask("/x", {}, token)).status, 201);
  assert.ok(seen.every(([, , sent]) => sent === "Bearer s3cret"));
  const invalid = await ask("/x", {}, "s3cret\nhalf");
  assert.equal(invalid.status, 0);
  assert.doesNotMatch(invalid.text, /s3cret|half/);
});

test("YouTrack: the check names what is missing, how to fix it, and only reads", () => {
  const wrong = (tracker) => tracker.check().filter(({ level }) => level !== "ok").map(({ level, text, fix }) => `${level}: ${text} | ${fix ?? ""}`);
  const check = (options, settings = {}) => {
    const { fake } = make(options);
    const found = wrong(youtrack({ ...TRACKER, ...settings }, fake.send));
    assert.ok(fake.calls.every(([method]) => method === "GET"));
    return found;
  };
  const only = (found, pattern) => {
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0], pattern);
  };
  only(wrong(youtrack(TRACKER, () => ({ status: 401, text: "" }))), /^problem: .*does not accept the token.*Make a new one/);
  only(wrong(youtrack(TRACKER, () => ({ status: 0, text: "no route" }))), /^problem: .*could not be reached: no route.*connection/);
  only(wrong(youtrack(TRACKER, () => ({ status: 200, text: "<html>" }))), /^problem: .*not as YouTrack does.*connection/);
  only(check({ hasBundle: false }), /^problem: The states of WEB cannot be read.*access/);
  only(check({}, { project: "SHOP" }), /^problem: The project SHOP does not exist.*tracker\.project/);
  only(check({ stateType: "StateMachineProjectCustomField" }), /^problem: .*run by a workflow.*plain list/);
  only(check({ assigneeType: null }), /^problem: .*no "Assignee" field.*Add a field/);
  only(check({ assigneeType: "user[*]" }), /^problem: .*more than one person.*for one person/);
  const without = (...names) => STATES.filter(([name]) => !names.includes(name));
  only(check({ states: without("In Review") }), /^problem: WEB has no state "In Review" for In Review.*tracker\.columns/);
  assert.deepEqual(check({ states: without("Staged") }), []);
  only(check({ states: [...without("Merged"), ["Merged", true]] }), /^problem: .*"Merged" counts as resolved.*Change that/);
  const { fake } = make({ states: [...without("Merged"), ["Merged", true]] });
  assert.ok(!youtrack(TRACKER, fake.send).check().some(({ text }) => text.includes("has its place")));
});

test("YouTrack: get and list expose priority, due date and tags, and ignore other or unknown fields", () => {
  const { tracker, fake } = make();
  const midday = Date.UTC(2026, 11, 30, 12, 0, 0);
  const dateTime = Date.UTC(2027, 0, 15, 16, 45, 0);
  const first = fake.add({
    title: "Urgent fix",
    priority: "Critical",
    due: midday,
    tags: ["bug", "checkout"],
    extraFields: [
      { name: "Spent time", $type: "PeriodIssueCustomField", value: { minutes: 90, presentation: "1h 30m" } },
      { name: "Story points", $type: "SimpleIssueCustomField", value: 5 },
      { name: "Future", $type: "UnknownIssueCustomField", value: { nested: [1, 2] } },
    ],
  });
  const second = fake.add({
    title: "Date-time due",
    priority: null,
    due: dateTime,
    dueName: "due date",
    dueType: "SimpleIssueCustomField",
    dueFieldType: "date and time",
  });
  const third = fake.add({
    title: "No due field",
    priority: false,
    dueName: null,
    extraFields: [
      { name: "Due Date", $type: "SimpleIssueCustomField", projectCustomField: { field: { fieldType: { id: "integer" } } }, value: 42 },
      { name: "Priority", $type: "UnknownIssueCustomField", value: { unexpected: true } },
    ],
  });
  const fourth = fake.add({
    title: "String priority",
    priority: false,
    dueName: null,
    extraFields: [{ name: "priority", $type: "SimpleIssueCustomField", value: " P1 " }],
  });

  const gotFirst = tracker.get(first);
  assert.equal(gotFirst.priority, "Critical");
  assert.equal(gotFirst.due, "2026-12-30");
  assert.deepEqual(gotFirst.labels, ["bug", "checkout"]);
  assert.equal("fields" in gotFirst, false);

  const gotSecond = tracker.get(second);
  assert.equal("priority" in gotSecond, false);
  assert.equal(gotSecond.due, "2027-01-15");
  assert.equal("labels" in gotSecond, false);

  const gotThird = tracker.get(third);
  assert.equal("priority" in gotThird, false);
  assert.equal("due" in gotThird, false);
  assert.equal("labels" in gotThird, false);

  const gotFourth = tracker.get(fourth);
  assert.equal(gotFourth.priority, "P1");
  assert.equal("due" in gotFourth, false);

  const listed = tracker.list();
  assert.deepEqual(listed.map(({ id, due }) => ({ id, ...(due ? { due } : {}) })), [
    { id: first, due: "2026-12-30" },
    { id: second, due: "2027-01-15" },
    { id: third },
    { id: fourth },
  ]);
});

test("YouTrack: comments paginate across deleted entries, sort chronologically, fall back for missing fields, and only read", () => {
  const { tracker, fake } = make();
  const base = Date.UTC(2026, 11, 1, 0, 0, 0);
  const raw = [];
  for (let i = 1; i <= 205; i += 1) {
    raw.push({
      author: `u${i}`,
      created: base + i * 86_400_000,
      text: `c${i}`,
      deleted: i === 5 || i === 100 || i === 200 || i === 202,
    });
  }
  const paged = fake.add({ title: "Long discussion", comments: raw });
  const gotPaged = tracker.comments(paged);
  assert.equal(gotPaged.length, 201);
  assert.equal(gotPaged[0].text, "c1");
  assert.equal(gotPaged.at(-1).text, "c205");
  assert.ok(!gotPaged.some(({ text }) => ["c5", "c100", "c200", "c202"].includes(text)));

  const edge = fake.add({
    title: "Edge comments",
    comments: [
      { author: { login: "  ", name: " Ben Jones " }, created: Date.UTC(2026, 11, 31, 23, 59, 59), text: "Later." },
      { author: { login: " ana ", name: "Ana Smith" }, created: Date.UTC(2026, 11, 29, 0, 0, 0), text: "Earlier." },
      { author: "ghost", created: Date.UTC(2026, 11, 30, 0, 0, 0), text: "Deleted.", deleted: true },
      { author: { name: "Cem" }, created: Date.UTC(2026, 11, 30, 12, 0, 0), text: null },
      { author: { login: "", name: " " }, created: null, text: "" },
      { author: null, created: "yesterday" },
      { created: 1e20, text: "Huge timestamp." },
    ],
  });
  assert.deepEqual(tracker.comments(edge), [
    { author: "ana", created: "2026-12-29", text: "Earlier." },
    { author: "Cem", created: "2026-12-30", text: "" },
    { author: "Ben Jones", created: "2026-12-31", text: "Later." },
    { author: "unknown", created: "", text: "" },
    { author: "unknown", created: "", text: "" },
    { author: "unknown", created: "", text: "Huge timestamp." },
  ]);

  const filtered = JSON.parse(fake.send("GET", `issues/${edge}/comments?fields=text`).text);
  assert.deepEqual(filtered[0], { $type: "IssueComment", text: "Later." });

  assert.throws(() => tracker.comments("GH-1"), /IDs here look like WEB-24/);
  assert.throws(() => tracker.comments("WEB-999"), /WEB-999 does not exist, or you may not see it/);
  assert.ok(fake.calls.every(([method]) => method === "GET"));
});

test("YouTrack: comments without a usable date do not upset the order, and come last", () => {
  const { tracker, fake } = make();
  const id = fake.add({
    title: "Mixed dates",
    comments: [
      { author: "ana", created: Date.UTC(2026, 11, 31), text: "Later." },
      { author: "ben", created: null, text: "No date." },
      { author: "cem", created: -1e20, text: "Out of range." },
      { author: "dee", created: Date.UTC(2026, 11, 29), text: "Earlier." },
    ],
  });
  assert.deepEqual(tracker.comments(id), [
    { author: "dee", created: "2026-12-29", text: "Earlier." },
    { author: "ana", created: "2026-12-31", text: "Later." },
    { author: "ben", created: "", text: "No date." },
    { author: "cem", created: "", text: "Out of range." },
  ]);
});
