// A tracker adapter is an object with these functions. `test/tracker-contract.mjs` checks one.
//
//   me()                   -> login of the signed-in person
//   get(id)                -> { id, title, body, url, open, status, assignees, priority?, due?, labels? }
//   list()                 -> [{ id, title, status, assignees, due? }], highest priority first
//   unplaced()             -> [{ id, title }], open items that are not on the board
//   create({ title, body, status }) -> id
//   claim(id)              assigns the item to the signed-in person
//   release(id)            undoes claim
//   setStatus(id, status)  one of STATUSES in config.mjs
//   check()                -> [{ level, text, fix }], for `rickshaw doctor`: what works and what does not. Only reads
//
// In `check`, the level is "ok", "warning" or "problem". `fix` says what to do; it is left out where the text does.
//
// `status` is null when the tracker's own status has no equivalent.
// Optional read-only fields (`priority`, `due` as YYYY-MM-DD, `labels`) are omitted when empty or absent.
import { githubProjects } from "./github-projects.mjs";
import { youtrack } from "./youtrack.mjs";

export function openTracker(config) {
  return config.tracker.type === "youtrack" ? youtrack(config.tracker) : githubProjects(config.tracker);
}
