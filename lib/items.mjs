// Item IDs, branch names and item files.
import { CliError } from "./run.mjs";

const SLUG_LENGTH = 40;
const PART = /^(([A-Za-z][A-Za-z0-9]*)-\d+)-p([1-9]\d*)$/;

/**
 * Accepts `GH-24`, `gh-24`, `#24` and `24`; the last two get the project's prefix. The project's own key gets the prefix's
 * spelling, which for YouTrack may be in mixed case. Any other key becomes capitals.
 */
export function parseId(text = "", prefix = "GH") {
  const number = /^#?([1-9]\d*)$/.exec(text);
  if (number) return `${prefix}-${number[1]}`;
  const full = /^([A-Za-z][A-Za-z0-9]*)-([1-9]\d*)$/.exec(text);
  if (full) return full[1].toLowerCase() === prefix.toLowerCase() ? `${prefix}-${full[2]}` : text.toUpperCase();
  throw new CliError(`"${text}" is not an item ID. Use something like ${prefix}-24.`);
}

/**
 * The part that a branch is for, or null. Its key is in capitals or spelled exactly as the project's prefix, so that a
 * branch of the user's own, such as `fix-12-p3`, is not taken for a part.
 */
export function parsePart(text = "", prefix = "GH") {
  const match = PART.exec(text);
  if (!match || (match[2] !== prefix && match[2] !== match[2].toUpperCase())) return null;
  return { name: text, id: match[1], number: Number(match[3]) };
}

/** A part's name as someone typed it, in any case. */
export function typedPart(text = "", prefix = "GH") {
  const match = /^([A-Za-z][A-Za-z0-9]*-[1-9]\d*)-p([1-9]\d*)$/i.exec(text);
  return match ? parsePart(partName(parseId(match[1], prefix), match[2]), prefix) : null;
}

export function partName(id, number) {
  return `${id}-p${number}`;
}

/** Text as part of a branch name: short, with only a-z, 0-9 and "-". */
export function slugOf(text) {
  const slug = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > SLUG_LENGTH ? slug.slice(0, SLUG_LENGTH + 1).replace(/-[^-]*$/, "").slice(0, SLUG_LENGTH) : slug;
}

export function branchName(id, title) {
  let slug = slugOf(title);
  if (slug === "" || /^p\d+$/.test(slug)) slug = `item${slug && `-${slug}`}`;
  return `${id}-${slug}`;
}

/** Branches of the item itself, not of its parts. */
export function itemBranches(id, branches) {
  return branches.filter((name) => name.startsWith(`${id}-`) && !/^p[1-9]\d*$/.test(name.slice(id.length + 1)));
}

export function itemPath(config, id) {
  return `${config.itemsDir}/${id}.md`;
}

/** @param from the branch of the experiment that the item continues, if any */
export function newItemFile({ id, title, url, body }, from) {
  return `---
id: ${id}
title: ${title.replace(/\s+/g, " ").trim()}
issue: ${url}${from ? `\nfrom: ${from}` : ""}
touches:
depends:
schema: no
---

# ${id}: ${title.replace(/\s+/g, " ").trim()}

## Scope

${demoteHeadings(body ?? "").trim() || "<!-- What changes, and why. -->"}

## Acceptance checks

<!-- How anyone can tell this is finished, one check per line. -->

## Plan

<!-- How it will be built. Give each worker's brief its own heading: "### Part 1: <name>". -->

## Notes

<!-- Progress, and anything the next session must know. -->

## Outcome

<!-- Written when the work is finished: what changed, which checks ran, who reviewed it, what is left. -->
`;
}

/** Keeps an issue's own headings and unclosed code blocks from breaking the item file's sections. */
function demoteHeadings(text) {
  const lines = readLines(text);
  const result = lines.map(({ line, code }) => (code ? line : line.replace(/^#{1,2}(?=\s)/, "###")));
  const open = lines.at(-1)?.fence;
  if (open) result.push(open);
  return result.join("\n");
}

/** Lines with whether each belongs to a fenced code block, and the fence still open after it. */
function readLines(text) {
  let fence = null;
  return text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => {
      const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
      const code = fence !== null || mark !== undefined;
      if (fence === null) fence = mark ?? null;
      else if (mark?.startsWith(fence) && line.trim() === mark) fence = null;
      return { line, code, fence };
    });
}

/** The text under a `## ` heading, without comments. Empty when it is missing or not filled in. */
export function section(file, name) {
  const found = [];
  let inside = false;
  for (const { line, code } of readLines(file)) {
    if (!code && /^##\s/.test(line)) inside = line.slice(2).trim().toLowerCase() === name.toLowerCase();
    else if (inside) found.push(line);
  }
  return found.join("\n").replace(/<!--[\s\S]*?-->/g, "").trim();
}

export function hasBrief(file, number) {
  return new RegExp(`^### Part ${number}\\b`, "m").test(section(file, "Plan"));
}
