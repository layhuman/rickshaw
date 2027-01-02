// Issues of a YouTrack project, through its REST API. The State field holds the status.
//
// The order of the items is the Priority field, then the issue number. The order of cards on an
// agile board belongs to that board, and a project can have several.
import { fileURLToPath } from "node:url";
import { STATUSES, checkStatuses, missingColumnAdvice } from "../config.mjs";
import { CliError, run } from "../run.mjs";

export const TOKEN = "YOUTRACK_TOKEN";
const REQUEST = fileURLToPath(new URL("request.mjs", import.meta.url));
const FIELDS = "customFields(name,$type,projectCustomField(field(fieldType(id))),value(name,login,ordinal))";
const PAGE = 200;

/** @param send sends a request and returns { status, text }; tests pass their own. */
export function youtrack({ url, project, columns = {}, goalType = null }, send = sender(url)) {
  const columnOf = (status) => columns[status] ?? status;
  const statusOf = (column) => STATUSES.find((status) => columnOf(status) === column) ?? null;

  function call(method, path, body) {
    const { status, text } = send(method, path, body);
    if (status >= 200 && status < 300) {
      try {
        return text === "" ? null : JSON.parse(text);
      } catch {
        throw new CliError(`${url} answered, but not as YouTrack does. Something in between, such as the sign-in page of a network, may have answered instead.`);
      }
    }
    if (status === 0) throw new CliError(`YouTrack at ${url} could not be reached: ${text}`);
    if (status === 401) throw new CliError(`YouTrack does not accept the token in ${TOKEN}. Make a new one in your YouTrack profile, under Account Security.`);
    let reason;
    try {
      const { error_description: description, error } = JSON.parse(text);
      reason = description ?? error;
    } catch {
      reason = text.slice(0, 200);
    }
    throw Object.assign(new CliError(`YouTrack refused this (${status}): ${reason}`), { status });
  }

  function read(id, fields) {
    if (!id.startsWith(`${project}-`)) throw new CliError(`${id} is not in this project. IDs here look like ${project}-24.`);
    try {
      return call("GET", `issues/${id}?fields=${fields}`);
    } catch (error) {
      if (error.status === 404) throw new CliError(`${id} does not exist, or you may not see it.`);
      throw error;
    }
  }

  const fieldOf = (issue, name) => (issue.customFields ?? []).find((field) => field?.name === name);
  const fieldMatching = (issue, name) => (issue.customFields ?? []).find((field) => field?.name?.trim().toLowerCase() === name);
  const assigneesOf = (issue) => [fieldOf(issue, "Assignee")?.value ?? []].flat().map((user) => user.login);
  const priorityOf = (issue) => {
    const value = fieldMatching(issue, "priority")?.value;
    if (typeof value === "string") return value.trim() || null;
    if (value && typeof value === "object" && typeof value.name === "string") return value.name.trim() || null;
    return null;
  };
  const dueOf = (issue) => {
    const field = fieldMatching(issue, "due date");
    if (!field || typeof field.value !== "number" || !Number.isFinite(field.value)) return null;
    const isDate = field.$type === "DateIssueCustomField"
      || (field.$type === "SimpleIssueCustomField" && ["date", "date and time"].includes(field.projectCustomField?.field?.fieldType?.id));
    if (!isDate) return null;
    const date = new Date(field.value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  };
  /** The timestamp, if it is a number that names a date, or null. */
  const timeOf = (value) => (Number.isFinite(value) && !Number.isNaN(new Date(value).getTime()) ? value : null);
  const labelsOf = (issue) => (issue.tags ?? []).map((tag) => (typeof tag?.name === "string" ? tag.name.trim() : "")).filter(Boolean);
  const isGoalType = (name) => typeof name === "string" && name.trim().toLowerCase() === (goalType ?? "Goal").trim().toLowerCase();
  const isGoal = (issue) => isGoalType(fieldMatching(issue, "type")?.value?.name);
  const parentsOf = (issue) => (issue.parent?.issues ?? []).filter((parent) => parent.idReadable.startsWith(`${project}-`));
  const write = (id, field, value) => call("POST", `issues/${id}?fields=idReadable`, { customFields: [{ name: field.name, $type: field.$type, value }] });

  const projectFields = (about = "field(name)") => call("GET", `admin/projects/${project}/customFields?$top=100&fields=$type,${about},bundle(values(name,isResolved,archived,ordinal))`);

  /** The states that can be used, from the project's fields. */
  function statesIn(fields) {
    const field = fields.find((one) => one.field.name === "State");
    if (field?.$type !== "StateProjectCustomField") throw new CliError(`${project} has no "State" field with a plain list of states, or it is run by a workflow. Rickshaw cannot set a status there.`);
    if (!field.bundle?.values) throw new CliError(`The states of ${project} cannot be read. You may not have the permission to see them.`);
    return field.bundle.values.filter((value) => !value.archived);
  }

  /** The State field, once it is certain that it can hold this status. */
  function stateFor(status, states = statesIn(projectFields())) {
    const state = states.find((value) => value.name === columnOf(status));
    if (!state) {
      const names = states.map((value) => value.name).join(", ");
      throw new CliError(`${project} has no state "${columnOf(status)}" for ${status}. It has: ${names}. ${missingColumnAdvice(status)}`);
    }
    const isEnd = status === "Live" || status === "Dropped";
    if (state.isResolved !== isEnd) {
      throw new CliError(`In YouTrack, the state "${state.name}" ${state.isResolved ? "counts" : "does not count"} as resolved, but ${status} means that the work ${isEnd ? "is over" : "goes on"}. Change that in the project's State field, or use another state in "tracker.columns".`);
    }
    return { name: "State", $type: "StateIssueCustomField", value: { name: state.name } };
  }

  /** The value of the Type field that marks a goal, or an error that says which there are. */
  function goalTypeIn(fields) {
    const values = (fields.find((one) => one.field.name.trim().toLowerCase() === "type")?.bundle?.values ?? []).filter((value) => !value.archived);
    const type = values.find((value) => isGoalType(value.name));
    if (type) return type.name;
    const has = values.length > 0 ? `It has: ${values.map((value) => value.name).join(", ")}.` : 'It has no "Type" field with a list of types, or you may not see it.';
    throw new CliError(`${project} has no type "${goalType ?? "Goal"}" for goals. ${has} Add it to the project's Type field, or name another type in "tracker.goalType" in .rickshaw/project.json.`);
  }

  const goalField = () => {
    const fields = projectFields();
    const { name } = fields.find((one) => one.field.name.trim().toLowerCase() === "type")?.field ?? {};
    return { name, $type: "SingleEnumIssueCustomField", value: { name: goalTypeIn(fields) } };
  };

  // The order of `list`: the ordinal of Priority, where the lowest comes first and no value comes last, then the number.
  const rankOf = (issue) => fieldOf(issue, "Priority")?.value?.ordinal ?? Number.MAX_SAFE_INTEGER;
  const numberOf = (issue) => Number(issue.idReadable.split("-").at(-1));
  const inOrder = (a, b) => rankOf(a) - rankOf(b) || numberOf(a) - numberOf(b);

  /** The values of Priority that can be set. */
  function priorities() {
    const field = projectFields().find((one) => one.field.name === "Priority");
    if (field?.$type !== "EnumProjectCustomField") throw new CliError(`${project} has no "Priority" field with a single value from a list, so nothing was changed. Add one to the project, or ask its owner.`);
    if (!field.bundle?.values) throw new CliError(`The values of "Priority" in ${project} cannot be read, so nothing was changed. Ask its owner for the permission to see them.`);
    return field.bundle.values.filter((value) => !value.archived);
  }

  function assign(id, field, login) {
    if (field.$type === "SingleUserIssueCustomField") return write(id, field, login && { login });
    throw new CliError(`The "Assignee" field of ${project} takes more than one person, which Rickshaw does not support.`);
  }

  function assigneeField(issue) {
    const field = fieldOf(issue, "Assignee");
    if (!field) throw new CliError(`${project} has no "Assignee" field, or you may not see it.`);
    return field;
  }

  function checkFields() {
    const fields = projectFields("field(name,fieldType(id))");
    const found = [];
    const assignee = fields.find((one) => one.field.name === "Assignee");
    if (!assignee) found.push({ level: "problem", text: `${project} has no "Assignee" field, or you may not see it.`, fix: "Add a field of that name for one person to the project, or ask its owner for access." });
    // For example user[1] for one person, and user[*] for several.
    else if (assignee.field.fieldType?.id?.endsWith("[*]")) found.push({ level: "problem", text: `The "Assignee" field of ${project} takes more than one person.`, fix: "Replace it with a field for one person." });
    // Goals are optional, so a missing type matters only to a project that names one.
    if (goalType) {
      try {
        goalTypeIn(fields);
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        found.push({ level: "problem", text: error.message });
      }
    }
    let states;
    try {
      states = statesIn(fields);
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      return [...found, { level: "problem", text: error.message, fix: "Use a State field with a plain list of states in this project, or ask its owner for access." }];
    }
    const names = states.map((state) => state.name);
    const statuses = checkStatuses(names, columns, `${project} has no state`);
    const wrong = STATUSES.filter((status) => names.includes(columnOf(status))).flatMap((status) => {
      try {
        stateFor(status, states);
        return [];
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        return [{ level: "problem", text: error.message }];
      }
    });
    return [...found, ...(wrong.length > 0 ? statuses.filter(({ level }) => level === "problem") : statuses), ...wrong];
  }

  // A comment with no usable date goes after the dated ones.
  const byTime = (a, b) => {
    const ta = timeOf(a.created);
    const tb = timeOf(b.created);
    if (ta === tb) return 0;
    if (ta === null) return 1;
    if (tb === null) return -1;
    return ta - tb;
  };

  /** What YouTrack sends for comments, without the deleted ones, oldest first. */
  const normalizeComments = (raw) =>
    raw
      .filter((comment) => comment && !comment.deleted)
      .sort(byTime)
      .map((comment) => {
        const author = (typeof comment.author?.login === "string" && comment.author.login.trim())
          || (typeof comment.author?.name === "string" && comment.author.name.trim())
          || "unknown";
        const time = timeOf(comment.created);
        const created = time === null ? "" : new Date(time).toISOString().slice(0, 10);
        const text = typeof comment.text === "string" ? comment.text : "";
        return { author, created, text };
      });

  const me = () => call("GET", "users/me?fields=login").login;

  return {
    check() {
      const signedIn = { level: "ok", text: `YouTrack accepts the token in ${TOKEN}` };
      const found = [];
      try {
        me();
        found.push(signedIn);
        const { shortName } = call("GET", `admin/projects/${project}?fields=id,shortName`);
        // Rickshaw names branches and files after the setting, so it must be the spelling that YouTrack's IDs have.
        if (shortName && shortName !== project && shortName.toLowerCase() === project.toLowerCase()) {
          found.push({ level: "problem", text: `YouTrack spells the project's key ${shortName}, not ${project}.`, fix: `Finish the team's open items first. Then set "tracker.project" in .rickshaw/project.json to "${shortName}". Branches and item files with the old spelling are not found afterwards.` });
        }
        return [...found, ...checkFields()];
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        if (error.status === 404 && found.length > 0) return [...found, { level: "problem", text: `The project ${project} does not exist, or you may not see it.`, fix: 'Correct "tracker.project" in .rickshaw/project.json, spelled exactly as in YouTrack\'s IDs, capitals and small letters included, or ask its owner for access.' }];
        return [...found, { level: "problem", text: error.message, ...(error.message.includes(TOKEN) ? {} : { fix: "Check the connection, \"tracker.url\" in .rickshaw/project.json, and what you may do in YouTrack." }) }];
      }
    },

    me,

    get(id) {
      const issue = read(id, `idReadable,summary,description,resolved,tags(name),parent(issues(idReadable,summary,customFields(name,value(name)))),${FIELDS}`);
      const goal = isGoal(issue) ? null : parentsOf(issue).find(isGoal);
      const priority = priorityOf(issue);
      const due = dueOf(issue);
      const labels = labelsOf(issue);
      return {
        id: issue.idReadable,
        title: issue.summary,
        body: issue.description ?? "",
        url: `${url}/issue/${issue.idReadable}`,
        open: issue.resolved === null,
        status: statusOf(fieldOf(issue, "State")?.value?.name),
        assignees: assigneesOf(issue),
        ...(priority ? { priority } : {}),
        ...(due ? { due } : {}),
        ...(labels.length > 0 ? { labels } : {}),
        ...(isGoal(issue) ? { isGoal: true } : {}),
        ...(goal ? { goal: { id: goal.idReadable, title: goal.summary } } : {}),
      };
    },

    comments(id) {
      if (!id.startsWith(`${project}-`)) throw new CliError(`${id} is not in this project. IDs here look like ${project}-24.`);
      const raw = [];
      let skip = 0;
      for (;;) {
        let page;
        try {
          page = call("GET", `issues/${id}/comments?$top=${PAGE}&$skip=${skip}&fields=author(login,name),created,deleted,text`);
        } catch (error) {
          if (error.status === 404) throw new CliError(`${id} does not exist, or you may not see it.`);
          throw error;
        }
        raw.push(...page);
        skip += page.length;
        if (page.length < PAGE) break;
      }
      return normalizeComments(raw);
    },

    addComment(id, text) {
      if (!id.startsWith(`${project}-`)) throw new CliError(`${id} is not in this project. IDs here look like ${project}-24.`);
      try {
        call("POST", `issues/${id}/comments?fields=id`, { text });
      } catch (error) {
        if (error.status === 404) throw new CliError(`${id} does not exist, or you may not see it.`);
        throw error;
      }
    },

    openComments() {
      const issues = [];
      for (;;) {
        const query = encodeURIComponent(`project: {${project}} #Unresolved has: comments sort by: {issue id} asc`);
        const page = call("GET", `issues?query=${query}&$top=${PAGE}&$skip=${issues.length}&fields=idReadable,summary,resolved,comments(author(login,name),created,deleted,text),customFields(name,value(name))`);
        issues.push(...page);
        if (page.length < PAGE) break;
      }
      return issues
        .filter((issue) => issue.resolved === null)
        .map((issue) => ({
          id: issue.idReadable,
          title: issue.summary,
          status: statusOf(fieldOf(issue, "State")?.value?.name),
          comments: normalizeComments(issue.comments ?? []),
        }))
        .filter((item) => item.comments.length > 0);
    },

    list() {
      const issues = [];
      for (;;) {
        const query = encodeURIComponent(`project: {${project}} sort by: {issue id} asc`);
        const page = call("GET", `issues?query=${query}&$top=${PAGE}&$skip=${issues.length}&fields=idReadable,summary,resolved,parent(issues(idReadable)),${FIELDS}`);
        issues.push(...page);
        if (page.length < PAGE) break;
      }
      const goals = new Set(issues.filter(isGoal).map((issue) => issue.idReadable));
      return issues
        .sort(inOrder)
        .map((issue) => {
          const due = dueOf(issue);
          const isOne = goals.has(issue.idReadable);
          const goal = isOne ? null : parentsOf(issue).find((parent) => goals.has(parent.idReadable));
          return {
            id: issue.idReadable,
            title: issue.summary,
            status: statusOf(fieldOf(issue, "State")?.value?.name),
            assignees: assigneesOf(issue),
            ...(due ? { due } : {}),
            ...(isOne ? { isGoal: true, open: issue.resolved === null } : {}),
            ...(goal ? { goal: goal.idReadable } : {}),
          };
        });
    },

    // Every YouTrack issue has a state, so `list` has them all.
    unplaced: () => [],

    create({ title, body, status, goal, isGoal: asGoal = false }) {
      const fields = [stateFor(status), ...(asGoal ? [goalField()] : [])];
      // Its ID names the kind of link and the direction, whatever the server calls them.
      const link = goal && read(goal, "subtasks(id)").subtasks?.id;
      if (goal && !link) throw new CliError(`The subtasks of ${goal} cannot be read, so nothing was created. You may not have the permission to link issues.`);
      const { id } = call("GET", `admin/projects/${project}?fields=id`);
      const made = call("POST", "issues?fields=id,idReadable", { project: { id }, summary: title, description: body, customFields: fields });
      try {
        if (goal) call("POST", `issues/${goal}/links/${link}/issues?fields=idReadable`, { id: made.id });
      } catch (error) {
        throw new CliError(`${made.idReadable} was created as ${status}, but could not be linked to ${goal}. Do not create it again. Make it a subtask of ${goal} in YouTrack: ${error.message}`);
      }
      return made.idReadable;
    },

    claim(id) {
      const issue = read(id, FIELDS);
      const field = assigneeField(issue);
      const login = me();
      const [holder] = assigneesOf(issue);
      // There is room for one person only, so claiming would push the other one out.
      if (holder && holder !== login) throw new CliError(`${holder} has just claimed ${id}. Agree who takes it.`);
      if (!holder) assign(id, field, login);
    },

    release(id) {
      const issue = read(id, FIELDS);
      if (assigneesOf(issue).includes(me())) assign(id, assigneeField(issue), null);
    },

    setStatus(id, status) {
      read(id, "idReadable");
      const { value, ...field } = stateFor(status);
      write(id, field, value);
    },

    prioritize(id, { above, below }) {
      const other = above ?? below;
      const moved = read(id, `idReadable,${FIELDS}`);
      const target = read(other, `idReadable,${FIELDS}`);
      const field = fieldOf(moved, "Priority");
      if (field?.$type !== "SingleEnumIssueCustomField") throw new CliError(`${id} has no "Priority" field with a single value from a list, so nothing was changed. Check the field in YouTrack, or ask the project's owner.`);
      const isRight = (issue) => (above ? inOrder(issue, target) < 0 : inOrder(issue, target) > 0);
      const done = (changed, name) => ({ changed, ...(name ? { priority: name } : {}) });
      if (isRight(moved)) return done(false, field.value?.name);
      const values = priorities();
      const wanted = fieldOf(target, "Priority")?.value;
      const gives = (value) => isRight({ idReadable: moved.idReadable, customFields: [{ name: "Priority", value }] });
      // The other item's value changes least. If the numbers then give the wrong order, take the nearest value beyond it.
      const same = values.find((value) => value.name === wanted?.name);
      const rank = rankOf(target);
      const beyond = values
        .filter((value) => (above ? value.ordinal < rank : value.ordinal > rank))
        .sort((a, b) => (above ? b.ordinal - a.ordinal : a.ordinal - b.ordinal))[0];
      const value = same && gives(same) ? same : beyond;
      if (!value) {
        const why = wanted
          ? `${other} is ${wanted.name}, no value of "Priority" is ${above ? "higher" : "lower"}, and among equals the lower number comes first`
          : `${other} has no priority, which comes after every value, and among those without one the lower number comes first`;
        throw new CliError(`No priority puts ${id} ${above ? "above" : "below"} ${other}, so nothing was changed: ${why}. Change the priority of ${other} first: rickshaw prioritize ${other} ${above ? "--below" : "--above"} <ID>, or set it in YouTrack.`);
      }
      write(id, { name: field.name, $type: field.$type }, { name: value.name });
      return done(true, value.name);
    },
  };
}

function sender(url) {
  if (!process.env[TOKEN]) {
    throw new CliError(`${TOKEN} is not set. Make a permanent token in your YouTrack profile, under Account Security, with the scope YouTrack, and put it in your shell's environment. Never put it in the project.`);
  }
  // `request.mjs` removes what is around the token. Inside it, the error about it would show the token.
  if (!/^[\x21-\x7e]+$/.test(process.env[TOKEN].trim())) throw new CliError(`${TOKEN} has a space, a line break or another character inside that no token has. Copy the token again, and set it without them.`);
  return (method, path, body) => {
    const input = JSON.stringify({ url: `${url}/api/${path}`, method, body, tokenVariable: TOKEN });
    return JSON.parse(run(process.execPath, [REQUEST], { input }).out);
  };
}
