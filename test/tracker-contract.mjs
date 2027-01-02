// What every tracker adapter must do. `make` returns { tracker, seed, rival }:
//   seed({ title, body?, status?, assignees?, open?, comments? }) -> id
//   rival(id, login) assigns someone else
import assert from "node:assert/strict";
import { test } from "node:test";
import { STATUSES } from "../lib/config.mjs";

/**
 * @param hasLoose whether an issue can exist without a place on the board
 * @param hasComments whether the adapter reads issue comments
 * @param hasMessaging whether the adapter posts comments, and lists those of the open items
 */
export function trackerContract(name, make, { hasLoose = true, hasComments = false, hasMessaging = false } = {}) {
  test(`${name}: reads an item`, () => {
    const { tracker, seed } = make();
    const id = seed({ title: "Link", body: "Broken.", status: "Todo", assignees: ["ana"] });
    const item = tracker.get(id);
    assert.equal(item.id, id);
    assert.equal(item.title, "Link");
    assert.equal(item.body, "Broken.");
    assert.equal(item.open, true);
    assert.equal(item.status, "Todo");
    assert.deepEqual(item.assignees, ["ana"]);
    assert.ok(item.url);
  });

  test(`${name}: an item whose place has no meaning here has no status, until it gets one`, () => {
    const { tracker, seed } = make();
    const id = seed({ title: "Loose", status: null });
    assert.equal(tracker.get(id).status, null);
    tracker.setStatus(id, "Doing");
    assert.equal(tracker.get(id).status, "Doing");
  });

  test(`${name}: every status can be set and read back`, () => {
    const { tracker, seed } = make();
    for (const status of STATUSES) {
      const id = seed({ title: status, status: "Todo" });
      tracker.setStatus(id, status);
      const item = tracker.get(id);
      assert.equal(item.status, status);
      assert.equal(item.open, !["Live", "Dropped"].includes(status), `${status} leaves the item ${item.open ? "open" : "closed"}`);
    }
  });

  test(`${name}: claiming adds only me, and releasing leaves others alone`, () => {
    const { tracker, seed, rival } = make();
    const id = seed({ title: "Shared", status: "Todo" });
    tracker.claim(id);
    assert.deepEqual(tracker.get(id).assignees, [tracker.me()]);
    rival(id, "ana");
    tracker.release(id);
    assert.deepEqual(tracker.get(id).assignees, ["ana"]);
  });

  test(`${name}: lists items in the order of the board`, () => {
    const { tracker, seed } = make();
    const first = seed({ title: "One", status: "Todo" });
    const second = seed({ title: "Two", status: "Doing", assignees: ["ana"] });
    assert.deepEqual(tracker.list(), [
      { id: first, title: "One", status: "Todo", assignees: [] },
      { id: second, title: "Two", status: "Doing", assignees: ["ana"] },
    ]);
  });

  test(`${name}: puts an item above or below another one, and leaves the rest in their order`, () => {
    const { tracker, seed } = make();
    const [a, b, c] = ["A", "B", "C"].map((title) => seed({ title, status: "Todo" }));
    const ids = () => tracker.list().map((item) => item.id);
    for (const [id, side, other] of [[c, "above", a], [c, "below", b], [a, "below", b], [b, "below", a]]) {
      const before = ids();
      assert.equal(tracker.prioritize(id, { [side]: other }).changed, true, `${id} ${side} ${other}`);
      const after = ids();
      assert.equal(after.indexOf(id) < after.indexOf(other), side === "above", `${id} ${side} ${other}: ${after}`);
      assert.deepEqual(after.filter((one) => one !== id), before.filter((one) => one !== id));
      assert.equal(tracker.prioritize(id, { [side]: other }).changed, false);
      assert.deepEqual(ids(), after);
    }
  });

  test(`${name}: refuses to order an item by one that does not exist, and changes nothing`, () => {
    const { tracker, seed } = make();
    const id = seed({ title: "A", status: "Todo" });
    const before = tracker.list();
    const missing = id.replace(/\d+$/, "99");
    assert.throws(() => tracker.prioritize(id, { above: missing }), /does not exist/);
    assert.throws(() => tracker.prioritize(missing, { below: id }), /does not exist/);
    assert.deepEqual(tracker.list(), before);
  });

  test(`${name}: creates an item with the status asked for`, () => {
    const { tracker } = make();
    for (const status of ["Todo", "Decide"]) {
      const item = tracker.get(tracker.create({ title: "New", body: "Text", status }));
      assert.deepEqual([item.title, item.body, item.status, item.open], ["New", "Text", status, true]);
    }
  });

  test(`${name}: creates a goal and an item under it, and reads both back`, () => {
    const { tracker } = make();
    const goal = tracker.create({ title: "V1 is out", body: "Why.", status: "Todo", isGoal: true });
    const item = tracker.create({ title: "Build", body: "Text", status: "Decide", goal });
    const other = tracker.create({ title: "Alone", body: "Text", status: "Todo" });
    assert.equal(tracker.get(goal).isGoal, true);
    assert.equal("goal" in tracker.get(goal), false);
    assert.deepEqual(tracker.get(item).goal, { id: goal, title: "V1 is out" });
    assert.equal("isGoal" in tracker.get(item), false);
    for (const key of ["goal", "isGoal"]) assert.equal(key in tracker.get(other), false);
    assert.deepEqual(tracker.list(), [
      { id: goal, title: "V1 is out", status: "Todo", assignees: [], isGoal: true, open: true },
      { id: item, title: "Build", status: "Decide", assignees: [], goal },
      { id: other, title: "Alone", status: "Todo", assignees: [] },
    ]);
    tracker.setStatus(goal, "Live");
    assert.equal(tracker.list()[0].open, false);
  });

  test(`${name}: a parent that is not a goal does not count, and neither does the parent of a goal`, () => {
    const { tracker } = make();
    const plain = tracker.create({ title: "Plain", body: "x", status: "Todo" });
    const under = tracker.create({ title: "Under", body: "x", status: "Todo", goal: plain });
    const goal = tracker.create({ title: "Goal", body: "x", status: "Todo", isGoal: true });
    const nested = tracker.create({ title: "Nested", body: "x", status: "Todo", isGoal: true, goal });
    for (const id of [under, nested]) {
      assert.equal("goal" in tracker.get(id), false);
      assert.equal("goal" in tracker.list().find((item) => item.id === id), false);
    }
  });

  test(`${name}: a check of a good tracker finds nothing wrong, and changes nothing`, () => {
    const { tracker, seed } = make();
    seed({ title: "One", status: "Todo", assignees: ["ana"] });
    const before = tracker.list();
    const found = tracker.check();
    assert.ok(found.length > 0);
    for (const { level, text } of found) assert.equal(level, "ok", text);
    assert.deepEqual(tracker.list(), before);
  });

  if (hasLoose) test(`${name}: lists open items that are not on the board`, () => {
    const { tracker, seed } = make();
    seed({ title: "Placed", status: "Todo" });
    const loose = seed({ title: "Loose", status: null });
    seed({ title: "Closed", status: null, open: false });
    assert.deepEqual(tracker.unplaced(), [{ id: loose, title: "Loose" }]);
    assert.ok(!tracker.list().some((item) => item.id === loose));
  });

  if (hasComments) test(`${name}: reads an item's comments in chronological order, or an empty list`, () => {
    const { tracker, seed } = make();
    const quiet = seed({ title: "Quiet", status: "Todo" });
    assert.deepEqual(tracker.comments(quiet), []);
    const discussed = seed({
      title: "Discussed",
      status: "Todo",
      comments: [
        { author: "ana", created: "2026-12-29", text: "First note." },
        { author: "ben", created: "2026-12-30", text: "Second note." },
      ],
    });
    assert.deepEqual(tracker.comments(discussed), [
      { author: "ana", created: "2026-12-29", text: "First note." },
      { author: "ben", created: "2026-12-30", text: "Second note." },
    ]);
  });

  if (hasMessaging) test(`${name}: posts a comment as me, which is read back`, () => {
    const { tracker, seed } = make();
    const id = seed({ title: "Ask", status: "Doing" });
    const text = "@ana which one?\n\nThe old or the new.";
    tracker.addComment(id, text);
    const [posted, ...rest] = tracker.comments(id);
    assert.deepEqual([posted.author, posted.text, rest.length], [tracker.me(), text, 0]);
    assert.deepEqual(tracker.openComments(), [{ id, title: "Ask", status: "Doing", comments: [posted] }]);
  });

  if (hasMessaging) test(`${name}: lists the comments of open items only, and only of items that have some`, () => {
    const { tracker, seed } = make();
    const comments = [{ author: "ana", created: "2026-12-29", text: "Note." }];
    seed({ title: "Quiet", status: "Todo" });
    const merged = seed({ title: "Merged", status: "Todo", comments });
    tracker.setStatus(merged, "Merged");
    for (const status of ["Live", "Dropped"]) tracker.setStatus(seed({ title: status, status: "Todo", comments }), status);
    assert.deepEqual(tracker.openComments(), [{ id: merged, title: "Merged", status: "Merged", comments }]);
  });
}
