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
export function youtrack({ url, project, columns = {} }, send = sender(url)) {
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
  const labelsOf = (issue) => (issue.tags ?? []).map((tag) => (typeof tag?.name === "string" ? tag.name.trim() : "")).filter(Boolean);
  const write = (id, field, value) => call("POST", `issues/${id}?fields=idReadable`, { customFields: [{ name: field.name, $type: field.$type, value }] });

  const projectFields = (about = "field(name)") => call("GET", `admin/projects/${project}/customFields?$top=100&fields=$type,${about},bundle(values(name,isResolved,archived))`);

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

  const me = () => call("GET", "users/me?fields=login").login;

  return {
    check() {
      const signedIn = { level: "ok", text: `YouTrack accepts the token in ${TOKEN}` };
      const found = [];
      try {
        me();
        found.push(signedIn);
        call("GET", `admin/projects/${project}?fields=id`);
        return [...found, ...checkFields()];
      } catch (error) {
        if (!(error instanceof CliError)) throw error;
        if (error.status === 404 && found.length > 0) return [...found, { level: "problem", text: `The project ${project} does not exist, or you may not see it.`, fix: 'Correct "tracker.project" in .rickshaw/project.json, or ask its owner for access.' }];
        return [...found, { level: "problem", text: error.message, ...(error.message.includes(TOKEN) ? {} : { fix: "Check the connection, \"tracker.url\" in .rickshaw/project.json, and what you may do in YouTrack." }) }];
      }
    },

    me,

    get(id) {
      const issue = read(id, `idReadable,summary,description,resolved,tags(name),${FIELDS}`);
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
      };
    },

    list() {
      const issues = [];
      for (;;) {
        const query = encodeURIComponent(`project: {${project}} sort by: {issue id} asc`);
        const page = call("GET", `issues?query=${query}&$top=${PAGE}&$skip=${issues.length}&fields=idReadable,summary,${FIELDS}`);
        issues.push(...page);
        if (page.length < PAGE) break;
      }
      const priority = (issue) => fieldOf(issue, "Priority")?.value?.ordinal ?? Number.MAX_SAFE_INTEGER;
      const number = (issue) => Number(issue.idReadable.split("-").at(-1));
      return issues
        .sort((a, b) => priority(a) - priority(b) || number(a) - number(b))
        .map((issue) => {
          const due = dueOf(issue);
          return {
            id: issue.idReadable,
            title: issue.summary,
            status: statusOf(fieldOf(issue, "State")?.value?.name),
            assignees: assigneesOf(issue),
            ...(due ? { due } : {}),
          };
        });
    },

    // Every YouTrack issue has a state, so `list` has them all.
    unplaced: () => [],

    create({ title, body, status }) {
      const state = stateFor(status);
      const { id } = call("GET", `admin/projects/${project}?fields=id`);
      return call("POST", "issues?fields=idReadable", { project: { id }, summary: title, description: body, customFields: [state] }).idReadable;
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
