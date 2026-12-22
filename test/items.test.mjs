import assert from "node:assert/strict";
import { test } from "node:test";
import { branchName, hasBrief, itemBranches, newItemFile, parseId, parsePart, section } from "../lib/items.mjs";

test("item IDs are read in the forms people type", () => {
  for (const text of ["24", "#24", "gh-24", "GH-24"]) assert.equal(parseId(text), "GH-24");
  assert.equal(parseId("dee-360"), "DEE-360");
  for (const text of ["", "GH-", "GH-0", "GH-24-p1", "../x", undefined]) assert.throws(() => parseId(text), /not an item ID/);
});

test("branches of an item and of its parts are told apart", () => {
  assert.equal(branchName("GH-24", "The link button: does nothing!"), "GH-24-the-link-button-does-nothing");
  assert.equal(branchName("GH-24", "B3: The toolbar's link button does nothing, without a message"), "GH-24-b3-the-toolbar-s-link-button-does");
  assert.equal(branchName("GH-24", "x".repeat(60)), `GH-24-${"x".repeat(40)}`);
  assert.equal(branchName("GH-24", "P1"), "GH-24-item-p1");
  assert.equal(branchName("GH-24", "日本"), "GH-24-item");
  assert.deepEqual(parsePart("GH-24-p2"), { name: "GH-24-p2", id: "GH-24", number: 2 });
  assert.equal(parsePart("GH-24-link"), null);
  assert.deepEqual(itemBranches("GH-2", ["GH-2-a", "GH-2-p1", "GH-24-b", "main"]), ["GH-2-a"]);
});

test("an issue's own headings and open code blocks cannot take over the item file's sections", () => {
  const body = "Broken.\r\n\r\n## Outcome\r\nnot really\r\n# Plan\r\n```sh\r\n# a comment\r\n## Notes";
  const file = newItemFile({ id: "GH-1", title: "A\nB", url: "u", body });
  assert.match(file, /^title: A B$/m);
  assert.equal(section(file, "Outcome"), "");
  assert.equal(section(file, "Plan"), "");
  const scope = section(file, "Scope");
  assert.match(scope, /^### Outcome\nnot really\n### Plan/m);
  assert.match(scope, /^# a comment\n## Notes\n```$/m);
});

test("a section is empty until something other than its comment is written", () => {
  const file = newItemFile({ id: "GH-1", title: "T", url: "u", body: "" });
  assert.equal(section(file, "Scope"), "");
  assert.equal(section(file, "Acceptance checks"), "");
  assert.equal(section(file.replace("## Outcome\n", "## Outcome\n\nDone.\n"), "outcome"), "Done.");
});

test("a part has a brief only under its own heading in the plan", () => {
  const file = newItemFile({ id: "GH-1", title: "T", url: "u", body: "### Part 1: from the issue" });
  assert.equal(hasBrief(file, 1), false);
  const planned = file.replace("## Plan\n", "## Plan\n\n### Part 1: button\nDo it.\n\n### Part 12: menu\n");
  assert.equal(hasBrief(planned, 1), true);
  assert.equal(hasBrief(planned, 2), false);
  assert.equal(hasBrief(planned, 12), true);
});
