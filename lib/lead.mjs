// Which session leads here. The record is one small file in the git folder that all worktrees share, and is never pushed.
// It is a reminder and not a lock: the newest session always wins, and plain git goes past it.
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Git } from "./git.mjs";
import { itemBranches } from "./items.mjs";
import { ago } from "./parts.mjs";
import { CliError } from "./run.mjs";

const say = (text) => void process.stdout.write(`${text}\n`);
const note = (text) => void process.stderr.write(`${text}\n`);

/** The agent tools that give each session an ID which its commands can see. Subagents share the ID of their session. */
const SESSION_IDS = ["CLAUDE_CODE_SESSION_ID"];

/** The ID of the session that runs this command, or null: another tool, or a person in a terminal. */
export const sessionOf = (env = process.env) => SESSION_IDS.map((name) => env[name]?.trim()).find(Boolean) ?? null;

/** A worker that Rickshaw started. It is never the lead, even though its tool may give it an ID. */
const isWorker = (env) => Boolean(env.RICKSHAW_RUN);

const fileOf = (git) => path.join(git.sharedDir(), "rickshaw-lead.json");

/** { session, since, folder, items }, or null. A damaged record is none: it must never lock anyone out. */
export function readLead(git) {
  try {
    const lead = JSON.parse(fs.readFileSync(fileOf(git), "utf8"));
    const isValid = lead && (lead.session === null || typeof lead.session === "string") && Number.isFinite(Date.parse(lead.since)) && Array.isArray(lead.items);
    return isValid ? { ...lead, items: lead.items.filter((id) => typeof id === "string") } : null;
  } catch {
    return null;
  }
}

/** By now the command has done its work, so a record that cannot be written is only reported. */
function write(git, lead) {
  const file = fileOf(git);
  const draft = `${file}.${process.pid}`;
  try {
    // In one step, so that nobody reads half of it.
    fs.writeFileSync(draft, JSON.stringify(lead));
    fs.renameSync(draft, file);
    return true;
  } catch (error) {
    fs.rmSync(draft, { force: true });
    note(`It could not be recorded which session leads here: ${error.message}`);
    return false;
  }
}

/** What the lead had open, one line for each item whose branch is still here. */
function openItems(git, lead) {
  const branches = git.branches();
  return lead.items.flatMap((id) => itemBranches(id, branches).map((branch) => `\n  ${id}  on ${branch}, last changed ${ago(git.branchMoved(branch))}`)).join("");
}

const about = (lead) => `It took the lead ${ago(Date.parse(lead.since))}${lead.folder ? `, in ${lead.folder}` : ""}.`;

/** After `start`: this session leads, and is told whom it replaces. */
export function becomeLead(git, id, env = process.env) {
  if (isWorker(env)) return;
  const session = sessionOf(env);
  const before = readLead(git);
  const isSame = before !== null && session !== null && before.session === session;
  const now = new Date().toISOString();
  const items = isSame ? [...new Set([...before.items, id])] : [id];
  if (!write(git, { session, since: isSame ? before.since : now, folder: git.cwd, items })) return;
  // Without an ID, this may well be the same session as before.
  if (!before || isSame || (session === null && before.session === null)) return;
  const others = openItems(git, { ...before, items: before.items.filter((one) => one !== id) });
  note(`This session is now the lead. It replaces another one. ${about(before).replace("It took", "That one took")} Tell the user, so that the other session can be closed.${others ? `\nThe other session had also started:${others}\nIts commits are on these branches. To continue one: rickshaw start <ID> --resume` : ""}`);
}

/** Refuses a session that was replaced. For commands that only a lead may run, before they change anything. */
export function requireLead(git, env = process.env) {
  const lead = readLead(git);
  if (!lead || isWorker(env)) return;
  const session = sessionOf(env);
  if (session === null) {
    if (lead.session !== null) note(`Another session may be the lead here. ${about(lead)} This tool gives its sessions no ID, so Rickshaw cannot tell. To see more: rickshaw lead`);
    return;
  }
  if (lead.session !== session) throw new CliError(replaced(git, lead));
}

function replaced(git, lead) {
  const items = openItems(git, lead);
  return `Another session is the lead here. ${about(lead)}${items ? ` It has started:${items}\n` : " "}Nothing was changed. Ask the user which session should lead. Only if they want this one: rickshaw lead --take`;
}

/** After `finish`: the item is no longer open. */
export function forgetItem(git, id) {
  const lead = readLead(git);
  if (lead?.items.includes(id)) write(git, { ...lead, items: lead.items.filter((one) => one !== id) });
}

/** `rickshaw lead`: exit code 0 if this session may go on, 1 if another one leads. */
export function lead(args, { git = Git.open(process.cwd()), env = process.env } = {}) {
  const { values } = parseArgs({ args, options: { take: { type: "boolean" } } });
  const session = sessionOf(env);
  const now = readLead(git);
  if (values.take) {
    if (isWorker(env)) throw new CliError("A worker cannot become the lead.");
    // It takes over the work as well, so the items stay on the list.
    if (now && session !== null && now.session === session) return say("This session is the lead already.");
    if (!write(git, { session, since: new Date().toISOString(), folder: git.cwd, items: now?.items ?? [] })) return 1;
    return say(`This session is now the lead.${now ? ` It replaces another one. ${about(now).replace("It took", "That one took")}` : ""}${now && openItems(git, now) ? ` It takes over:${openItems(git, now)}` : ""}`);
  }
  if (!now) return say("No session is recorded as the lead here. `rickshaw start` records it.");
  const items = openItems(git, now);
  const list = items ? ` It has started:${items}` : "";
  if (session !== null && now.session === session) return say(`This session is the lead. ${about(now)}${list}`);
  if (session === null) return say(`A session is recorded as the lead here. ${about(now)} This tool gives its sessions no ID, so Rickshaw cannot tell whether it is this one.${list}`);
  throw new CliError(replaced(git, now));
}
