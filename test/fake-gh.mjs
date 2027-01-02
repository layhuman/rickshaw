// Stands in for the GitHub CLI: answers the calls the adapter makes, from memory.
import { CliError } from "../lib/run.mjs";

export const COLUMNS = ["Decide", "Todo", "Doing", "Done (not deployed)", "Staged", "Live", "Dropped", "In Review", "Merged"];

export function fakeGh({ owner = "acme", repo = "acme/shop", project = 1, columns = COLUMNS, scopes = "gist, project, repo", permission = "WRITE", canUpdate = true, failure = null, repoLabels = ["bug", "goal"], linkFailure = null, page = 50 } = {}) {
  const issues = [];
  const calls = [];
  // GitHub does not tell capitals apart in labels.
  const same = (a, b) => a.toLowerCase() === b.toLowerCase();
  const find = (number) => issues.find((issue) => issue.number === Number(number));

  /** A comment as GitHub sends it. Its author is a teammate unless `association` says otherwise. */
  const commentNode = ({ author, created, text, association = "MEMBER", minimized = false }) => ({
    author: author === null ? null : { login: author },
    authorAssociation: association,
    createdAt: created ? `${created}T23:30:00Z` : null,
    body: text,
    isMinimized: minimized,
  });

  function add({ title, body = "", column = null, onBoard = column !== null, assignees = [], state = "OPEN", priority = null, priorityName = "Priority", priorityAsText = false, due = null, dueName = "Due Date", dueKey = "due date", labels = [], parent = null, stateReason = null, archived = false, comments = [] }) {
    const number = issues.length + 1;
    issues.push({ number, title, body, column, onBoard, archived, assignees: [...assignees], state, priority, priorityName, priorityAsText, due, dueName, dueKey, labels: [...labels], parent, stateReason, comments: comments.map(commentNode), url: `https://github.com/${repo}/issues/${number}` });
    return number;
  }

  /** Pull requests take numbers from the same series. */
  function addPullRequest(headRefName) {
    issues.push({ number: issues.length + 1, headRefName });
    return issues.length;
  }

  const card = (issue) => ({
    id: `card${issue.number}`,
    project: { id: "board", number: project, owner: { login: owner }, field: { id: "status", options: columns.map((name) => ({ id: `option:${name}`, name })) } },
    fieldValueByName: issue.column ? { name: issue.column } : null,
    fieldValues: {
      nodes: [
        {},
        ...(issue.column ? [{ name: issue.column, field: { name: "Status" } }] : []),
        ...(issue.priority ? [issue.priorityAsText ? { text: issue.priority, field: { name: issue.priorityName } } : { name: issue.priority, field: { name: issue.priorityName } }] : []),
        ...(issue.due ? [{ date: issue.due, field: { name: issue.dueName } }] : []),
      ],
    },
  });
  const otherBoard = { id: "x", project: { id: "other", number: project, owner: { login: "someone" }, field: null }, fieldValueByName: { name: "Live" } };

  // The order of the cards. A draft and an issue of another repository are on the board too.
  const order = ["cardDraft", "cardOther"];
  /** The order, with the cards that have joined the board since at the end. */
  function board() {
    for (const issue of issues) if (issue.onBoard && !order.includes(`card${issue.number}`)) order.push(`card${issue.number}`);
    return order;
  }

  function gh(args, input, login = "ben") {
    calls.push(args);
    const flag = (name) => args[args.indexOf(name) + 1];
    const fields = Object.fromEntries(args.flatMap((arg, i) => (["-f", "-F"].includes(args[i - 1]) ? [[arg.slice(0, arg.indexOf("=")), arg.slice(arg.indexOf("=") + 1)]] : [])));
    const command = args.slice(0, 2).join(" ");
    if (failure) throw new CliError(failure);
    if (command === "api user") return login;
    if (command === "api -i") return `HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n${scopes === null ? "" : `X-Oauth-Scopes: ${scopes}\r\n`}\r\n{"login":"ben"}`;
    if (command === "api graphql" && fields.query.includes("viewerPermission")) {
      if (`${fields.repoOwner}/${fields.repo}` !== repo) throw new CliError("gh: Could not resolve to a Repository with the name 'x'.");
      if (fields.owner === owner && Number(fields.project) !== project) throw new CliError("gh: Could not resolve to a ProjectV2 with the number 9.");
      const board = { viewerCanUpdate: canUpdate, field: columns && { options: columns.map((name) => ({ name })) } };
      return JSON.stringify({ data: { repository: { viewerPermission: permission }, repositoryOwner: fields.owner === owner ? { projectV2: board } : null } });
    }
    if (command === "api graphql" && fields.query.includes("subIssues(")) {
      const from = Number(fields.cursor ?? 0);
      const goals = issues.filter((issue) => issue.labels?.some((name) => same(name, fields.label)));
      const nodes = goals.slice(from, from + page).map(({ number, state }) => ({
        number, state,
        subIssues: { nodes: [null, { number: 1, title: "Theirs", state: "CLOSED", stateReason: "COMPLETED", repository: { nameWithOwner: "acme/other" } }, ...issues.filter((issue) => issue.parent === number).map((issue) => ({ number: issue.number, title: issue.title, state: issue.state, stateReason: issue.stateReason ?? null, repository: { nameWithOwner: repo } }))] },
      }));
      return JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: from + page < goals.length, endCursor: String(from + page) }, nodes } } } });
    }
    if (command === "api graphql" && fields.query.includes("addSubIssue")) {
      if (linkFailure) throw new CliError(linkFailure);
      find(fields.url.split("/").at(-1)).parent = Number(fields.goal.replace("issue", ""));
      return "{}";
    }
    if (command === "label list") {
      const found = repoLabels.filter((name) => name.toLowerCase().includes(flag("--search").toLowerCase()));
      // Seen with gh 2.45: without a match it prints nothing, where `issue list` prints [].
      return found.length > 0 ? JSON.stringify(found.map((name) => ({ name }))) : "";
    }
    if (command === "label create") {
      repoLabels.push(args[2]);
      return "";
    }
    if (command === "api graphql" && fields.query.includes("comments(last:")) {
      const from = Number(fields.cursor ?? 0);
      const last = Number(/comments\(last: (\d+)/.exec(fields.query)[1]);
      const open = issues.filter((issue) => issue.state === "OPEN");
      const nodes = open.slice(from, from + page).map((issue) => ({
        number: issue.number,
        title: issue.title,
        projectItems: { nodes: [otherBoard, ...(issue.onBoard ? [card(issue)] : [])] },
        comments: { pageInfo: { hasPreviousPage: issue.comments.length > last }, nodes: issue.comments.slice(-last) },
      }));
      return JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: from + page < open.length, endCursor: String(from + page) }, nodes } } } });
    }
    if (command === "api graphql" && fields.query.includes("comments(first:")) {
      const issue = find(fields.number);
      if (!issue) throw new CliError(`gh: Could not resolve to an issue or pull request with the number of ${fields.number}.`);
      if (issue.headRefName) return JSON.stringify({ data: { repository: { issueOrPullRequest: { headRefName: issue.headRefName } } } });
      const from = Number(fields.cursor ?? 0);
      const to = from + Number(/comments\(first: (\d+)/.exec(fields.query)[1]);
      const comments = { pageInfo: { hasNextPage: to < issue.comments.length, endCursor: String(to) }, nodes: issue.comments.slice(from, to) };
      return JSON.stringify({ data: { repository: { issueOrPullRequest: { comments } } } });
    }
    if (command === "api graphql" && fields.query.startsWith("query")) {
      const issue = find(fields.number);
      if (!issue) throw new Error(`gh: Could not resolve to an issue or pull request with the number of ${fields.number}.`);
      if (issue.headRefName) return JSON.stringify({ data: { repository: { issueOrPullRequest: { headRefName: issue.headRefName } } } });
      const above = issue.parent && find(issue.parent);
      const parent = above ? { number: above.number, title: above.title, repository: { nameWithOwner: repo }, labels: { nodes: above.labels.map((name) => ({ name })) } } : null;
      return JSON.stringify({
        data: { repository: { issueOrPullRequest: { ...issue, id: `issue${issue.number}`, parent, assignees: { nodes: issue.assignees.map((login) => ({ login })) }, labels: { nodes: issue.labels.map((name) => ({ name })) }, projectItems: { nodes: [otherBoard, ...(issue.onBoard ? [card(issue)] : [])] } } } },
      });
    }
    if (command === "api graphql" && fields.query.includes("updateProjectV2ItemPosition")) {
      const cards = board();
      if (fields.project !== "board" || !cards.includes(fields.item) || (fields.after && !cards.includes(fields.after))) throw new CliError("gh: Could not resolve to a node");
      cards.splice(cards.indexOf(fields.item), 1);
      cards.splice(fields.after ? cards.indexOf(fields.after) + 1 : 0, 0, fields.item);
      return "{}";
    }
    if (command === "api graphql") {
      find(fields.item.replace("card", "")).column = fields.option.replace("option:", "");
      return "{}";
    }
    if (command === "project item-add") {
      find(flag("--url").split("/").at(-1)).onBoard = true;
      return "{}";
    }
    if (command === "project item-list") {
      const others = { cardDraft: { type: "DraftIssue", title: "a note" }, cardOther: { type: "Issue", number: 1, repository: "acme/other" } };
      const cards = board().flatMap((id) => {
        if (others[id]) return [{ id, content: others[id] }];
        const issue = find(id.replace("card", ""));
        if (!issue.onBoard || issue.archived) return [];
        return [{
          id,
          content: { type: "Issue", number: issue.number, title: issue.title, repository: repo },
          ...(issue.column && { status: issue.column }),
          ...(issue.assignees.length > 0 && { assignees: issue.assignees }),
          ...(issue.due && { [issue.dueKey]: issue.due }),
        }];
      });
      return JSON.stringify({ items: cards.slice(0, Number(flag("--limit"))) });
    }
    if (command === "issue list") return JSON.stringify(issues.filter((issue) => issue.state === "OPEN").map(({ number, title }) => ({ number, title })));
    if (command === "issue create") {
      const wanted = args.includes("--label") ? [flag("--label")] : [];
      const labels = repoLabels.filter((name) => wanted.some((label) => same(name, label)));
      if (labels.length < wanted.length) throw new CliError(`could not add label: '${wanted}' not found`);
      return `Creating issue in ${repo}\n${issues[add({ title: flag("--title"), body: input, labels }) - 1].url}`.split("\n").at(-1);
    }
    if (command === "issue comment") {
      // GitHub takes comments on pull requests too.
      if (flag("--body-file") !== "-") throw new Error("The text of a comment belongs on standard input.");
      (find(args[2]).comments ??= []).push(commentNode({ author: login, created: "2027-01-01", text: input }));
      return "";
    }
    if (command === "issue edit") {
      const issue = find(args[2]);
      if (args.includes("--add-assignee")) issue.assignees = [...new Set([...issue.assignees, "ben"])];
      if (args.includes("--remove-assignee")) issue.assignees = issue.assignees.filter((login) => login !== "ben");
      return "";
    }
    if (command === "issue close") {
      find(args[2]).state = "CLOSED";
      return "";
    }
    throw new Error(`Unexpected call: gh ${args.join(" ")}`);
  }
  /** The same GitHub, for another account. */
  const as = (login) => (args, input) => gh(args, input, login);
  return { gh, as, add, addPullRequest, calls, issues, repoLabels };
}
