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
const TRACKER = { type: "youtrack", url: "https://acme.youtrack.cloud", project: "DEE", columns: COLUMNS };

function make(options) {
  const fake = fakeYoutrack(options);
  return {
    fake,
    tracker: youtrack(TRACKER, fake.send),
    seed: ({ status = "Todo", assignees = [], open, ...issue }) => fake.add({ ...issue, state: status === null ? "Backlog" : (COLUMNS[status] ?? status), assignee: assignees[0] ?? null }),
    rival: (id, login) => void (fake.issues.find((issue) => issue.id === id).assignee = login),
  };
}

trackerContract("YouTrack", make, { hasLoose: false });

test("the stand-in for YouTrack returns only what a request asks for, as the real server does", () => {
  const { fake, seed } = make();
  const id = seed({ title: "x", assignees: ["ana"] });
  const ask = (path) => JSON.parse(fake.send("GET", path).text);
  assert.deepEqual(ask(`issues/${id}?fields=idReadable`), { $type: "Entity", idReadable: id });
  assert.deepEqual(ask(`issues/${id}`), { $type: "Entity" });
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
  assert.deepEqual([...ids.slice(0, 3), ids.at(-1)], ["DEE-203", "DEE-1", "DEE-2", "DEE-205"]);
});

test("YouTrack: claiming never pushes out someone who was faster", () => {
  const { tracker, seed } = make();
  const id = seed({ title: "x", assignees: ["ana"] });
  assert.throws(() => tracker.claim(id), /ana has just claimed DEE-1/);
  assert.deepEqual(tracker.get(id).assignees, ["ana"]);
});

test("YouTrack: a state that is missing, archived, or resolved at the wrong time changes nothing", () => {
  const without = make({ states: STATES.filter(([name]) => name !== "Staged") });
  without.seed({ title: "x" });
  assert.throws(() => without.tracker.setStatus("DEE-1", "Staged"), /no state "Staged" for Staged\. It has: Open.*Backlog\. Set/);
  assert.throws(() => youtrack({ ...TRACKER, columns: { Todo: "Old" } }, without.fake.send).setStatus("DEE-1", "Todo"), /no state "Old"/);

  const wrong = make({ states: [["Open"], ["Merged", true], ["Done", false]] });
  wrong.seed({ title: "x" });
  assert.throws(() => wrong.tracker.setStatus("DEE-1", "Merged"), /"Merged" counts as resolved/);
  assert.throws(() => wrong.tracker.setStatus("DEE-1", "Live"), /"Done" does not count as resolved/);
  assert.throws(() => make({ stateType: "StateMachineProjectCustomField" }).tracker.create({ title: "x", body: "y", status: "Todo" }), /run by a workflow/);
  assert.equal(without.fake.issues[0].state, "Open");
  for (const { fake } of [without, wrong]) assert.ok(fake.calls.every(([method]) => method === "GET"));
});

test("YouTrack: a project without Staged is told that it may not need it, and other states are not", () => {
  const { tracker, seed, fake } = make({ states: [["Open"], ["Merged"]] });
  seed({ title: "x" });
  assert.throws(() => tracker.setStatus("DEE-1", "Staged"), {
    message: 'DEE has no state "Staged" for Staged. It has: Open, Merged. Set "tracker.columns" in .rickshaw/project.json. A project without a test environment does not need Staged: its items go from Merged straight to Live, with `rickshaw release Live <commit>`.',
  });
  for (const status of ["Decide", "Doing", "In Review", "Live", "Dropped"]) {
    assert.throws(() => tracker.setStatus("DEE-1", status), { message: `DEE has no state "${COLUMNS[status] ?? status}" for ${status}. It has: Open, Merged. Set "tracker.columns" in .rickshaw/project.json.` });
  }
  assert.equal(fake.issues[0].state, "Open");
});

test("YouTrack: errors say what to do", () => {
  const answering = (status, text = "") => youtrack(TRACKER, () => ({ status, text }));
  assert.throws(() => make().tracker.get("GH-1"), /IDs here look like DEE-24/);
  assert.throws(() => make().tracker.get("DEE-9"), /does not exist, or you may not see it/);
  assert.throws(() => answering(401).me(), /does not accept the token in YOUTRACK_TOKEN/);
  assert.throws(() => answering(0, "no route").me(), /could not be reached: no route/);
  assert.throws(() => answering(403, '{"error":"Forbidden","error_description":"No permission"}').me(), /\(403\): No permission/);
  assert.throws(() => answering(502, "<html>").me(), /\(502\): <html>/);
});

test("YouTrack: a token goes only to an address its owner can trust", (t) => {
  const check = (url) => checkConfig({ ...SETTINGS, tracker: { ...TRACKER, url } });
  assert.equal(check("https://acme.youtrack.cloud").tracker.project, "DEE");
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
  assert.match(rickshaw(root, "status", "24").err, /DEE-24 has no branch here/);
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
  only(check({ hasBundle: false }), /^problem: The states of DEE cannot be read.*access/);
  only(check({}, { project: "SHOP" }), /^problem: The project SHOP does not exist.*tracker\.project/);
  only(check({ stateType: "StateMachineProjectCustomField" }), /^problem: .*run by a workflow.*plain list/);
  only(check({ assigneeType: null }), /^problem: .*no "Assignee" field.*Add a field/);
  only(check({ assigneeType: "user[*]" }), /^problem: .*more than one person.*for one person/);
  const without = (...names) => STATES.filter(([name]) => !names.includes(name));
  only(check({ states: without("In Review") }), /^problem: DEE has no state "In Review" for In Review.*tracker\.columns/);
  assert.deepEqual(check({ states: without("Staged") }), []);
  only(check({ states: [...without("Merged"), ["Merged", true]] }), /^problem: .*"Merged" counts as resolved.*Change that/);
  const { fake } = make({ states: [...without("Merged"), ["Merged", true]] });
  assert.ok(!youtrack(TRACKER, fake.send).check().some(({ text }) => text.includes("has its place")));
});
