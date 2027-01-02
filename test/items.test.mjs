import assert from "node:assert/strict";
import { test } from "node:test";
import { branchName, hasBrief, itemBranches, newItemFile, parseId, parsePart, section, typedPart } from "../lib/items.mjs";

test("item IDs are read in the forms people type", () => {
  for (const text of ["24", "#24", "gh-24", "GH-24"]) assert.equal(parseId(text), "GH-24");
  assert.equal(parseId("web-360"), "WEB-360");
  for (const text of ["", "GH-", "GH-0", "GH-24-p1", "../x", undefined]) assert.throws(() => parseId(text), /not an item ID/);
});

test("a key in mixed case keeps the settings' spelling, however it is typed", () => {
  for (const text of ["3", "#3", "shopclone1-3", "SHOPCLONE1-3", "ShopClone1-3"]) assert.equal(parseId(text, "ShopClone1"), "ShopClone1-3", text);
  assert.equal(parseId("web-3", "ShopClone1"), "WEB-3");
  for (const text of ["shopclone1-3-p2", "SHOPCLONE1-3-P2", "ShopClone1-3-p2"]) assert.equal(typedPart(text, "ShopClone1")?.name, "ShopClone1-3-p2", text);
  assert.equal(typedPart("gh-24-P1").name, "GH-24-p1");
  for (const text of [undefined, "", "ShopClone1-3", "3-p1", "ShopClone1-3-p0"]) assert.equal(typedPart(text, "ShopClone1"), null, String(text));
});

test("only the project's own spelling, or capitals, makes a branch a part", () => {
  assert.deepEqual(parsePart("ShopClone1-3-p2", "ShopClone1"), { name: "ShopClone1-3-p2", id: "ShopClone1-3", number: 2 });
  assert.equal(parsePart("SHOP-3-p2", "ShopClone1").id, "SHOP-3");
  for (const name of ["shopclone1-3-p2", "Shopclone1-3-p2", "fix-12-p3", "ShopClone1-3-P2"]) assert.equal(parsePart(name, "ShopClone1"), null, name);
  for (const name of ["fix-12-p3", "gh-24-p1"]) assert.equal(parsePart(name), null, name);
  assert.deepEqual(itemBranches("ShopClone1-3", ["ShopClone1-3-a", "ShopClone1-3-p1", "ShopClone1-30-b"]), ["ShopClone1-3-a"]);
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
