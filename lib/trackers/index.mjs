// A tracker adapter is an object with these functions. `test/tracker-contract.mjs` checks one.
//
//   me()                   -> login of the signed-in person
//   get(id)                -> { id, title, body, url, open, status, assignees }
//   list()                 -> [{ id, title, status, assignees }], highest priority first
//   create({ title, body }) -> id, with the status Todo
//   claim(id)              assigns the item to the signed-in person
//   release(id)            undoes claim
//   setStatus(id, status)  one of STATUSES in config.mjs
//
// `status` is null when the tracker's own status has no equivalent.
import { githubProjects } from "./github-projects.mjs";

export function openTracker(config) {
  return githubProjects(config.tracker);
}
