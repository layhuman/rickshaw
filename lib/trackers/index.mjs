// A tracker adapter is an object with these functions. `test/tracker-contract.mjs` checks one.
//
//   me()                   -> login of the signed-in person
//   get(id)                -> { id, title, body, url, open, status, assignees, priority?, due?, labels?, goal?, isGoal? }
//   comments(id)           -> [{ author, created, text, isOutside? }], oldest first
//   addComment(id, text)   posts a comment on an item
//   openComments()         -> [{ id, title, status, comments }], the open items that have comments, with the comments
//                          as `comments(id)` gives them
//   list()                 -> [{ id, title, status, assignees, due?, goal?, isGoal?, open?, finished? }], highest priority first
//   unplaced()             -> [{ id, title, goal?, isGoal?, finished? }], open items that are not on the board
//   create({ title, body, status, goal?, isGoal? }) -> id
//   claim(id)              assigns the item to the signed-in person
//   release(id)            undoes claim
//   setStatus(id, status)  one of STATUSES in config.mjs
//   prioritize(id, { above } or { below }) -> { changed, priority? }, puts the item above or below another one in `list`.
//                          Writes only to `id`, and throws a CliError, having changed nothing, if it cannot be done.
//                          `priority` is the name of the item's value, where the order comes from one
//   check()                -> [{ level, text, fix }], for `rickshaw doctor`: what works and what does not. Only reads
//
// In `comments`, `created` is UTC YYYY-MM-DD, or "" if missing. It returns [] when there are none. Comments that were
// deleted or hidden in the tracker are left out. `isOutside: true` marks an author who is not in the team, where anyone
// may comment; it is left out for teammates, and always in YouTrack.
//
// In `check`, the level is "ok", "warning" or "problem". `fix` says what to do; it is left out where the text does.
//
// `status` is null when the tracker's own status has no equivalent.
// Optional fields (`priority`, `due` as YYYY-MM-DD, `labels`) are omitted when empty or absent. They are only read,
// except that `priority` changes through `prioritize`, and only through it.
//
// A goal is an issue that groups items. It has `isGoal: true`, and in `list` also `open`. An item under one has `goal`:
// { id, title } from `get`, and the ID from `list` and `unplaced`. All are left out where they do not apply. A parent
// that is not a goal is left out too, and so is the parent of a goal. `create` takes the ID of an existing goal.
// `finished` holds the closed items of a goal that neither list has, as { id, title, status }.
import { githubProjects } from "./github-projects.mjs";
import { youtrack } from "./youtrack.mjs";

export function openTracker(config) {
  return config.tracker.type === "youtrack" ? youtrack(config.tracker) : githubProjects(config.tracker);
}
