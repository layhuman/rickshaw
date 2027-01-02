import { doctor } from "./doctor.mjs";
import { experiment } from "./experiments.mjs";
import { Git } from "./git.mjs";
import { install } from "./install.mjs";
import { lead } from "./lead.mjs";
import * as lifecycle from "./lifecycle.mjs";
import { supervise } from "./launch.mjs";
import * as messages from "./messages.mjs";
import { CliError } from "./run.mjs";
import { look, suggestUpdate } from "./update.mjs";
import { UPDATE, isOlder, projectVersion, version } from "./version.mjs";
import * as workers from "./workers.mjs";

const HELP = `rickshaw <command>

Items
  items                     your items in progress, and what is ready to start, with due dates
  items --all               every item by status and goal, with due dates, and issues not on the board
  goals                     the open goals, nearest due date first, with their progress and items
  show <ID>                 an item's text, status, assignees, goal, priority, due date, labels
                            and comments (on YouTrack)
  speak <ID> <file>         post the text of a file as a comment on an item (on YouTrack)
       --to <login>         mention a teammate; may be given more than once
  inbox                     what waits for you: mentions, answers to your questions, and, for maintainers,
                            items to accept
  inbox --all               also the answers older than 14 days
  add "<title>" <file>      create an item from a text file, as Todo
       --status Decide      or as a question that needs an answer first
                            if the project names maintainers, items of others always start in Decide
       --goal <ID>          under a goal, which is an issue that groups items
       --as-goal            create a goal instead of an item; only maintainers, if there are any
  start <ID>                claim an item; creates its branch and item file. If this checkout is on another
                            item, it stays as it is, and the new one gets its own worktree
  start <ID> --resume       continue an item that is in progress, in the folder that has it
  start <ID> --from <name>  continue from an experiment instead of the main branch
  lead                      which session leads here, since when, and which items are open in which folder
                            exit code: 0 this session may go on, 1 another one leads
  lead --take               make this session the lead instead
  move <ID> <status>        change an item's status in the tracker
                            only maintainers, if there are any, take an item out of Decide, drop or reopen it
  prioritize <ID> --above <ID>  put an item above another one in priority
       --below <ID>         or under it, instead of --above; only maintainers, if there are any
                            moves the card on GitHub Projects, and sets the item's Priority on YouTrack
  finish <ID>               after the merge: mark it Merged, clean up, update main
  finish <ID> --delete-remote   also delete its branch on origin
  finish <ID> --delete-ignored  also delete files that git ignores in the item's own worktree, such as .env
  release <Staged|Live> <commit>   show which items a deployment contains
       --yes                and change their status; for maintainers, unless "releases" is "everyone"
       --label <app:web>    only items of one app, in a repository with several; items that also have
                            another app's label, or none, are listed but not changed

Experiments, before there is an item
  try <name>                open an experiment in its own branch and worktree
  try                       list the experiments, the team's pushed ones included

Parts, for the lead
  part <ID> <n>             give a worker a branch and worktree; prints its prompt
  part <ID> <n> --worker <name>   start that worker from the settings instead
  part <ID> <n> --branch-only   for tools that make their own worktrees
  status [<ID>]             what each part is doing; without an ID, the parts of all items here
                            and how many part slots are in use
  wait [<ID>]               until every part of the item is ready or one is blocked
                            without an ID, until any part of any item is ready or blocked
  wait <ID> --any           until one part of the item is ready or blocked
       --timeout <minutes>  give up after this long (60)
                            exit code: 0 ready, 2 blocked, 3 out of time, 1 error
  watch [<ID>]              show what the started workers are doing, as it happens
                            without an ID, those of all items here
  stop <part>               stop a worker that was started from the settings; its work stays
  return <part> <file>      send a part back with findings or an answer
       --worker <name>      and start that worker on it

Parts, for the worker
  done                      run the project's checks and tell the lead it is ready
  blocked "<question>"      ask the lead

Project
  install                   put the skills, a documentation standard and a settings file into this project
                            also adds the optional skills named under "skills" in the settings, and deletes
                            those no longer named there. Stops if a file was edited by hand
  install --force           overwrite or delete installed files that were edited by hand
  doctor                    check this computer and the settings, and say how to fix what is missing

Once a day, a command may say that a newer version is out. It never updates by itself. To turn that off,
set RICKSHAW_NO_UPDATE_CHECK=1.
`;

/** Command name -> async (args) => exit code. */
const COMMANDS = {
  items: (args) => lifecycle.items(args),
  goals: (args) => lifecycle.goals(args),
  start: (args) => lifecycle.start(args),
  lead: (args) => lead(args),
  show: (args) => lifecycle.show(args),
  speak: (args) => messages.speak(args),
  inbox: (args) => messages.inbox(args),
  add: (args) => lifecycle.add(args),
  move: (args) => lifecycle.move(args),
  prioritize: (args) => lifecycle.prioritize(args),
  finish: (args) => lifecycle.finish(args),
  release: (args) => lifecycle.release(args),
  try: experiment,
  part: workers.part,
  done: workers.done,
  blocked: workers.blocked,
  status: workers.status,
  wait: workers.wait,
  watch: workers.watch,
  stop: workers.stop,
  return: workers.sendBack,
  supervise,
  "look-for-update": () => look(),
  install: (args) => install(args, version()),
  doctor: (args) => doctor(args),
};

/** The project's skills may describe commands that an older version does not have. Returns whether it said so. */
function warnIfOld() {
  let root;
  try {
    root = Git.open(process.cwd()).cwd;
  } catch (error) {
    if (error instanceof CliError) return false;
    throw error;
  }
  const needed = projectVersion(root);
  if (!needed || !isOlder(version(), needed)) return false;
  process.stderr.write(`rickshaw: this project uses version ${needed}, and yours is ${version()}. Update it: ${UPDATE}\n`);
  return true;
}

export async function main(argv) {
  const [name, ...args] = argv;
  try {
    if (name === undefined || name === "help" || name === "--help" || name === "-h") {
      process.stdout.write(HELP);
      return 0;
    }
    if (name === "--version" || name === "-v") {
      process.stdout.write(`${version()}\n`);
      return 0;
    }
    if (!["install", "supervise", "doctor", "look-for-update"].includes(name) && !warnIfOld()) suggestUpdate();
    if (!Object.hasOwn(COMMANDS, name)) throw new CliError(`There is no command "${name}". Run \`rickshaw help\`.`);
    return (await COMMANDS[name](args)) ?? 0;
  } catch (error) {
    if (error instanceof CliError || error.code?.startsWith?.("ERR_PARSE_ARGS")) {
      process.stderr.write(`rickshaw: ${error.message}\n`);
      return error.exitCode ?? 1;
    }
    throw error;
  }
}
