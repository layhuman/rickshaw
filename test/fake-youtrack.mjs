// Stands in for YouTrack: answers the requests the adapter makes, from memory.
// Compared with a real server on 2026-12-23. Like that one, it returns only the fields that a request asks for,
// adds `$type` to every object, and has custom fields that the adapter does not know.
export const STATES = [["Open"], ["In Progress"], ["In Review"], ["On hold"], ["Done", true], ["Canceled", true], ["Merged"], ["Staged"], ["Backlog"], ["Old", false, true]];
/** Highest first, as `[name, archived?]`; the ordinal is the place in the list. */
export const PRIORITIES = [["Show-stopper"], ["Critical"], ["Major"], ["Normal"], ["Minor"]];

/** Splits top-level comma-separated field specs, keeping nested `a(b,c)` together. */
function splitFields(fields) {
  const parts = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < fields.length; i += 1) {
    if (fields[i] === "(") depth += 1;
    else if (fields[i] === ")") depth -= 1;
    else if (fields[i] === "," && depth === 0) {
      parts.push(fields.slice(start, i));
      start = i + 1;
    }
  }
  if (start < fields.length) parts.push(fields.slice(start));
  return parts;
}

/** What `fields=a,b(c)` leaves of an answer, for any nesting depth. "Entity" stands for the types that the adapter does not look at. */
function only(value, fields) {
  if (Array.isArray(value)) return value.map((one) => only(one, fields));
  if (value === null || typeof value !== "object") return value;
  const kept = { $type: value.$type ?? "Entity" };
  for (const part of splitFields(fields)) {
    const open = part.indexOf("(");
    const name = (open === -1 ? part : part.slice(0, open)).trim();
    const inner = open === -1 ? "" : part.slice(open + 1, part.lastIndexOf(")"));
    if (name && name in value) kept[name] = only(value[name], inner);
  }
  return kept;
}

export function fakeYoutrack({ project = "WEB", states = STATES, login = "ben", stateType = "StateProjectCustomField", assigneeType = "user[1]", hasBundle = true, types = ["Task", "Goal"], linkFails = false, priorities = PRIORITIES, priorityType = "EnumProjectCustomField", priorityIssueType = "SingleEnumIssueCustomField", priorityBundle = true, now = () => Date.UTC(2027, 0, 1) } = {}) {
  const issues = [];
  const calls = [];
  const resolves = (name) => states.some(([state, isResolved]) => state === name && isResolved);
  // Without the project's field, as for someone who may not see it, the issues still show their values.
  const ordinalOf = (name) => (priorities ?? PRIORITIES).findIndex(([priority]) => priority === name);
  // A field with several values has the same type in the project as one with a single value. Only the issue's differs.
  const priorityValue = (name) => {
    const value = name && { name, ordinal: ordinalOf(name) };
    if (priorityIssueType !== "MultiEnumIssueCustomField") return value;
    return value ? [value] : [];
  };

  function add({ title, body = null, state = "Open", assignee = null, priority = "Normal", due = null, dueName = "Due Date", dueType = "DateIssueCustomField", dueFieldType = "date", tags = [], extraFields = [], type = "Task", parent = null, comments = [] }) {
    const id = `${project}-${issues.length + 1}`;
    const formattedComments = comments.map(({ author = null, created, text, deleted = false }, index) => ({
      $type: "IssueComment",
      id: `4-${id}-${index + 1}`,
      author: typeof author === "string" ? { $type: "User", login: author } : author ? { $type: "User", ...author } : null,
      ...(created !== undefined ? { created } : {}),
      ...(text !== undefined ? { text } : {}),
      deleted,
    }));
    issues.push({ id, title, body, state, assignee, priority, due, dueName, dueType, dueFieldType, tags: [...tags], extraFields: [...extraFields], type, parent, comments: formattedComments });
    return id;
  }

  // Compared with a real server on 2026-12-27: `parent` and `subtasks` are one object each, also when nothing is linked.
  const show = (issue) => ({ ...plain(issue), parent: { id: "165-3t", direction: "INWARD", issues: issues.filter(({ id }) => id === issue.parent).map(plain) }, subtasks: { id: "165-3s", direction: "OUTWARD", issues: issues.filter(({ parent }) => parent === issue.id).map(plain) } });
  const plain = (issue) => ({
    id: `3-${issue.id}`,
    idReadable: issue.id,
    summary: issue.title,
    description: issue.body,
    resolved: resolves(issue.state) ? 1 : null,
    tags: issue.tags.map((name) => ({ $type: "Tag", name })),
    customFields: [
      ...(issue.dueName ? [{ name: issue.dueName, $type: issue.dueType, projectCustomField: { field: { fieldType: { id: issue.dueFieldType } } }, value: issue.due }] : []),
      { name: "Reviewers", $type: "MultiUserIssueCustomField", value: [] },
      ...(issue.priority === false ? [] : [{ name: "Priority", $type: priorityIssueType, value: priorityValue(issue.priority) }]),
      { name: "Type", $type: "SingleEnumIssueCustomField", value: issue.type && { name: issue.type } },
      { name: "State", $type: "StateIssueCustomField", value: { name: issue.state } },
      { name: "Assignee", $type: "SingleUserIssueCustomField", value: issue.assignee && { login: issue.assignee } },
      ...issue.extraFields,
    ],
    comments: issue.comments,
  });

  function answer(method, path, body, actor) {
    const { pathname, searchParams } = new URL(path, "https://x/");
    if (pathname === "/users/me") return { login: actor };
    // Compared with a real server on 2027-01-02: `admin/projects/<key>` finds the project whatever the case, and `shortName` has YouTrack's own spelling.
    const isPath = (expected) => pathname.toLowerCase() === expected.toLowerCase();
    if (isPath(`/admin/projects/${project}`)) return { id: "0-1", shortName: project };
    if (isPath(`/admin/projects/${project}/customFields`)) {
      return [{ $type: "SimpleProjectCustomField", field: { name: "Due" } }, ...(priorities ? [{ $type: priorityType, field: { name: "Priority" }, bundle: priorityBundle ? { values: priorities.map(([name, archived = false], ordinal) => ({ name, archived, ordinal })) } : null }] : []), ...(types ? [{ $type: "EnumProjectCustomField", field: { name: "Type" }, bundle: { values: types.map((name) => ({ name, archived: false })) } }] : []), { $type: stateType, field: { name: "State" }, bundle: hasBundle ? { values: states.map(([name, isResolved = false, archived = false]) => ({ name, isResolved, archived })) } : null }, ...(assigneeType ? [{ $type: "UserProjectCustomField", field: { name: "Assignee", fieldType: { id: assigneeType } }, bundle: { values: [{ $type: "ProjectTeam", name: "Team" }] } }] : [])];
    }
    if (pathname === "/issues" && method === "POST") {
      if (body.project.id !== "0-1") return null;
      return { idReadable: add({ title: body.summary, body: body.description, state: body.customFields.find((field) => field.name === "State").value.name, type: body.customFields.find((field) => field.name === "Type")?.value.name }), id: `3-${project}-${issues.length}` };
    }
    if (pathname === "/issues") {
      const query = searchParams.get("query") ?? "";
      const found = issues.filter((issue) => !(query.includes("#Unresolved") && resolves(issue.state)) && !(query.includes("has: comments") && issue.comments.length === 0));
      const skip = Number(searchParams.get("$skip"));
      return found.slice(skip, skip + Number(searchParams.get("$top"))).map(show);
    }
    const link = /^\/issues\/([^/]+)\/links\/165-3s\/issues$/.exec(pathname);
    if (link && method === "POST") {
      const child = !linkFails && issues.find(({ id }) => body.id === `3-${id}`);
      if (!child) return null;
      child.parent = link[1];
      return show(child);
    }
    const commentsMatch = /^\/issues\/([^/]+)\/comments$/.exec(pathname);
    if (commentsMatch && method === "GET") {
      const target = issues.find((one) => one.id === commentsMatch[1]);
      if (!target) return null;
      const skip = Number(searchParams.get("$skip"));
      const top = searchParams.has("$top") ? Number(searchParams.get("$top")) : target.comments.length;
      return target.comments.slice(skip, skip + top);
    }
    if (commentsMatch && method === "POST") {
      const target = issues.find((one) => one.id === commentsMatch[1]);
      if (!target) return null;
      const comment = { $type: "IssueComment", id: `4-${target.id}-${target.comments.length + 1}`, author: { $type: "User", login: actor }, created: now(), text: body.text, deleted: false };
      target.comments.push(comment);
      return comment;
    }
    const issue = issues.find((one) => pathname === `/issues/${one.id}`);
    if (!issue) return null;
    for (const field of body?.customFields ?? []) {
      if (field.name === "State") issue.state = field.value.name;
      if (field.name === "Assignee") issue.assignee = field.value?.login ?? null;
      if (field.name === "Priority") {
        if (field.$type !== priorityIssueType || ordinalOf(field.value.name) === -1) return null;
        issue.priority = field.value.name;
      }
    }
    return show(issue);
  }

  /** Requests with the token of another account. */
  const sendAs = (actor) => (method, path, body) => {
    calls.push([method, path, body]);
    const found = answer(method, path, body, actor);
    return found ? { status: 200, text: JSON.stringify(only(found, new URL(path, "https://x/").searchParams.get("fields") ?? "")) } : { status: 404, text: '{"error":"Not Found","error_description":"Entity not found"}' };
  };

  return { send: sendAs(login), sendAs, add, issues, calls };
}
