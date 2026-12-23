// What every tracker adapter must do. `make` returns { tracker, seed, rival }:
//   seed({ title, body?, status?, assignees?, open? }) -> id
//   rival(id, login) assigns someone else
import assert from "node:assert/strict";
import { test } from "node:test";
import { STATUSES } from "../lib/config.mjs";

/** @param hasLoose whether an issue can exist without a place on the board */
export function trackerContract(name, make, { hasLoose = true } = {}) {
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

  test(`${name}: creates an item with the status asked for`, () => {
    const { tracker } = make();
    for (const status of ["Todo", "Decide"]) {
      const item = tracker.get(tracker.create({ title: "New", body: "Text", status }));
      assert.deepEqual([item.title, item.body, item.status, item.open], ["New", "Text", status, true]);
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
}
