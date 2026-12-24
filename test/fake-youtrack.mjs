// Stands in for YouTrack: answers the requests the adapter makes, from memory.
// Compared with a real server on 2026-12-23. Like that one, it returns only the fields that a request asks for,
// adds `$type` to every object, and has custom fields that the adapter does not know.
export const STATES = [["Open"], ["In Progress"], ["In Review"], ["On hold"], ["Done", true], ["Canceled", true], ["Merged"], ["Staged"], ["Backlog"], ["Old", false, true]];
const PRIORITIES = ["Critical", "Normal"];

/** What `fields=a,b(c)` leaves of an answer, for up to three levels of brackets. "Entity" stands for the types that the adapter does not look at. */
function only(value, fields) {
  if (Array.isArray(value)) return value.map((one) => only(one, fields));
  if (value === null || typeof value !== "object") return value;
  const kept = { $type: value.$type ?? "Entity" };
  for (const [, name, inner] of fields.matchAll(/([$\w]+)(?:\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\))?/g)) {
    if (name in value) kept[name] = only(value[name], inner ?? "");
  }
  return kept;
}

export function fakeYoutrack({ project = "WEB", states = STATES, login = "ben", stateType = "StateProjectCustomField", assigneeType = "user[1]", hasBundle = true } = {}) {
  const issues = [];
  const calls = [];
  const resolves = (name) => states.some(([state, isResolved]) => state === name && isResolved);

  function add({ title, body = null, state = "Open", assignee = null, priority = "Normal" }) {
    const id = `${project}-${issues.length + 1}`;
    issues.push({ id, title, body, state, assignee, priority });
    return id;
  }

  const show = (issue) => ({
    idReadable: issue.id,
    summary: issue.title,
    description: issue.body,
    resolved: resolves(issue.state) ? 1 : null,
    customFields: [
      { name: "Due", $type: "DateIssueCustomField", value: null },
      { name: "Reviewers", $type: "MultiUserIssueCustomField", value: [] },
      { name: "Priority", $type: "SingleEnumIssueCustomField", value: { name: issue.priority, ordinal: PRIORITIES.indexOf(issue.priority) } },
      { name: "State", $type: "StateIssueCustomField", value: { name: issue.state } },
      { name: "Assignee", $type: "SingleUserIssueCustomField", value: issue.assignee && { login: issue.assignee } },
    ],
  });

  function answer(method, path, body) {
    const { pathname, searchParams } = new URL(path, "https://x/");
    if (pathname === "/users/me") return { login };
    if (pathname === `/admin/projects/${project}`) return { id: "0-1" };
    if (pathname === `/admin/projects/${project}/customFields`) {
      return [{ $type: "SimpleProjectCustomField", field: { name: "Due" } }, { $type: stateType, field: { name: "State" }, bundle: hasBundle ? { values: states.map(([name, isResolved = false, archived = false]) => ({ name, isResolved, archived })) } : null }, ...(assigneeType ? [{ $type: "UserProjectCustomField", field: { name: "Assignee", fieldType: { id: assigneeType } }, bundle: { values: [{ $type: "ProjectTeam", name: "Team" }] } }] : [])];
    }
    if (pathname === "/issues" && method === "POST") {
      if (body.project.id !== "0-1") return null;
      return { idReadable: add({ title: body.summary, body: body.description, state: body.customFields.find((field) => field.name === "State").value.name }) };
    }
    if (pathname === "/issues") return issues.slice(Number(searchParams.get("$skip")), Number(searchParams.get("$skip")) + Number(searchParams.get("$top"))).map(show);
    const issue = issues.find((one) => pathname === `/issues/${one.id}`);
    if (!issue) return null;
    for (const field of body?.customFields ?? []) {
      if (field.name === "State") issue.state = field.value.name;
      if (field.name === "Assignee") issue.assignee = field.value?.login ?? null;
    }
    return show(issue);
  }

  function send(method, path, body) {
    calls.push([method, path, body]);
    const found = answer(method, path, body);
    return found ? { status: 200, text: JSON.stringify(only(found, new URL(path, "https://x/").searchParams.get("fields") ?? "")) } : { status: 404, text: '{"error":"Not Found","error_description":"Entity not found"}' };
  }

  return { send, add, issues, calls };
}
