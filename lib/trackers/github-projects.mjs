// GitHub issues on a Projects board, through the GitHub CLI.
import { STATUSES, checkStatuses, missingColumnAdvice } from "../config.mjs";
import { CliError, run } from "../run.mjs";

const ISSUE = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issueOrPullRequest(number: $number) {
      ... on PullRequest { headRefName }
      ... on Issue {
        id number title body url state
        parent { number title repository { nameWithOwner } labels(first: 50) { nodes { name } } }
        assignees(first: 20) { nodes { login } }
        labels(first: 50) { nodes { name } }
        projectItems(first: 50) {
          nodes {
            id
            project {
              id number
              owner { ... on Organization { login } ... on User { login } }
              field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
            }
            fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
            fieldValues(first: 50) {
              nodes {
                ... on ProjectV2ItemFieldDateValue { date field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldSingleSelectValue { name field { ... on ProjectV2FieldCommon { name } } }
                ... on ProjectV2ItemFieldTextValue { text field { ... on ProjectV2FieldCommon { name } } }
              }
            }
          }
        }
      }
    }
  }
}`;

const SET_STATUS = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
  updateProjectV2ItemFieldValue(input: { projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option } }) {
    projectV2Item { id }
  }
}`;

// Without `after`, the card goes to the top.
const SET_POSITION = `mutation($project: ID!, $item: ID!, $after: ID) {
  updateProjectV2ItemPosition(input: { projectId: $project, itemId: $item, afterId: $after }) { clientMutationId }
}`;

// GitHub allows at most 100 sub-issues under one issue, so only the goals need more than one page.
const GOALS = `query($owner: String!, $repo: String!, $label: String!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    issues(first: 50, after: $cursor, labels: [$label]) {
      pageInfo { hasNextPage endCursor }
      nodes { number state subIssues(first: 100) { nodes { number title state stateReason repository { nameWithOwner } } } }
    }
  }
}`;

const LINK = `mutation($goal: ID!, $url: String!) {
  addSubIssue(input: { issueId: $goal, subIssueUrl: $url }) { subIssue { number } }
}`;

const COMMENT = "author { login } authorAssociation createdAt body isMinimized";

const COMMENTS = `query($owner: String!, $repo: String!, $number: Int!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    issueOrPullRequest(number: $number) {
      ... on PullRequest { headRefName }
      ... on Issue { comments(first: 100, after: $cursor) { pageInfo { hasNextPage endCursor } nodes { ${COMMENT} } } }
    }
  }
}`;

// Costs 1 point of the hourly limit for each page. An issue with more comments than these is read on its own.
const OPEN_COMMENTS = `query($owner: String!, $repo: String!, $cursor: String) {
  repository(owner: $owner, name: $repo) {
    issues(first: 50, after: $cursor, states: [OPEN], orderBy: { field: CREATED_AT, direction: ASC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title
        projectItems(first: 50) {
          nodes {
            project { number owner { ... on Organization { login } ... on User { login } } }
            fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          }
        }
        comments(last: 100) { pageInfo { hasPreviousPage } nodes { ${COMMENT} } }
      }
    }
  }
}`;

/** What GitHub calls the author of a comment who is in the team. Anyone else, also if it does not say, is outside. */
const TEAM = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

const GOAL_LABEL = "goal";

const ACCESS = `query($owner: String!, $project: Int!, $repoOwner: String!, $repo: String!) {
  repository(owner: $repoOwner, name: $repo) { viewerPermission }
  repositoryOwner(login: $owner) {
    ... on ProjectV2Owner {
      projectV2(number: $project) {
        viewerCanUpdate
        field(name: "Status") { ... on ProjectV2SingleSelectField { options { name } } }
      }
    }
  }
}`;

const LIST_LIMIT = 1000;

/** For `rickshaw doctor`: whether the person is signed in, and with `needsBoard`, whether their token may change issues and projects. */
export function checkSignIn(gh, { needsBoard }) {
  // `gh auth` does not change a token that comes from the environment.
  const variable = ["GH_TOKEN", "GITHUB_TOKEN"].find((name) => process.env[name]);
  let answer;
  try {
    answer = gh(["api", "-i", "user"]);
  } catch (error) {
    if (!/HTTP 401|gh auth login/.test(error.message)) return { level: "problem", text: `GitHub could not be asked who you are: ${error.message}`, fix: "Solve what this message says, then run this again." };
    return { level: "problem", text: "GitHub does not accept your sign-in, or there is none.", fix: variable ? `Replace the token in ${variable}.` : `gh auth login${needsBoard ? " -s project" : ""}` };
  }
  if (!needsBoard) return { level: "ok", text: "Signed in to GitHub" };
  const scopes = (/^x-oauth-scopes:(.*)$/im.exec(answer)?.[1] ?? "").split(",").map((scope) => scope.trim()).filter(Boolean);
  if (scopes.length === 0) return { level: "warning", text: "Signed in to GitHub, but this token does not say what it may change.", fix: "If a command that changes an item fails, use a token that may write issues and projects." };
  const missing = [...(scopes.includes("project") ? [] : ["project"]), ...(scopes.includes("repo") || scopes.includes("public_repo") ? [] : ["repo"])];
  if (missing.length === 0) return { level: "ok", text: "Signed in to GitHub, with permission to change issues and projects" };
  return { level: "problem", text: `Your sign-in to GitHub does not have the permission \`${missing.join("` and `")}\`.`, fix: variable ? `Give the token in ${variable} the scope ${missing.join(" and ")}.` : `gh auth refresh -s ${missing.join(",")}` };
}

/** @param gh runs the GitHub CLI and returns its output; tests pass their own. */
export function githubProjects({ owner, repo, project, columns = {} }, gh = (args, input) => run("gh", args, { input }).out) {
  const [repoOwner, repoName] = repo.split("/");
  const columnOf = (status) => columns[status] ?? status;
  const statusOf = (column) => STATUSES.find((status) => columnOf(status) === column) ?? null;
  const same = (a, b) => a?.toLowerCase() === b.toLowerCase();
  const isDate = (value) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  };
  const cardField = (card, name) => (card?.fieldValues?.nodes ?? []).find((node) => same(node?.field?.name?.trim(), name));
  const dueInList = (item) => {
    for (const [key, value] of Object.entries(item)) {
      const normalized = key.trim().toLowerCase();
      if ((normalized === "due date" || normalized === "duedate") && isDate(value)) return value;
    }
    return null;
  };

  const labelsOf = (issue) => (issue.labels?.nodes ?? []).map((label) => (typeof label?.name === "string" ? label.name.trim() : "")).filter(Boolean);
  const isGoal = (issue) => labelsOf(issue).some((name) => same(name, GOAL_LABEL));

  /** The goals of the repository, and what `list` and `unplaced` say about an issue because of them. */
  function readGoals() {
    const goals = new Map();
    const goalOf = new Map();
    for (let cursor = null; ; ) {
      const page = JSON.parse(gh(["api", "graphql", "-f", `query=${GOALS}`, "-f", `owner=${repoOwner}`, "-f", `repo=${repoName}`, "-f", `label=${GOAL_LABEL}`, ...(cursor ? ["-f", `cursor=${cursor}`] : [])])).data.repository.issues;
      for (const goal of page.nodes) {
        // A sub-issue in a repository that the person may not see can be null.
        const items = goal.subIssues.nodes.filter((item) => same(item?.repository?.nameWithOwner, repo));
        goals.set(goal.number, { open: goal.state === "OPEN", items });
        for (const item of items) goalOf.set(item.number, `GH-${goal.number}`);
      }
      if (!page.pageInfo.hasNextPage) break;
      cursor = page.pageInfo.endCursor;
    }
    return {
      open: (number) => goals.get(number).open,
      /** `placed` holds the numbers on the board. */
      about(number, placed) {
        if (!goals.has(number)) return goalOf.has(number) ? { goal: goalOf.get(number) } : {};
        // Neither the board nor the list of open issues has these, for example because the card was archived.
        const finished = goals.get(number).items.filter((item) => item.state === "CLOSED" && !placed.has(item.number) && !goals.has(item.number))
          .map((item) => ({ id: `GH-${item.number}`, title: item.title, status: ["NOT_PLANNED", "DUPLICATE"].includes(item.stateReason) ? "Dropped" : "Live" }));
        return { isGoal: true, ...(finished.length > 0 ? { finished } : {}) };
      },
    };
  }

  /** Every card of the board in its order, also drafts and issues of other repositories. */
  const cards = () => JSON.parse(gh(["project", "item-list", String(project), "--owner", owner, "--limit", String(LIST_LIMIT), "--format", "json"])).items;

  function listWith(goals) {
    const items = cards().filter((item) => item.content?.type === "Issue" && same(item.content.repository, repo));
    const placed = new Set(items.map((item) => item.content.number));
    return items.map((item) => {
      const due = dueInList(item);
      const about = goals.about(item.content.number, placed);
      return {
        id: `GH-${item.content.number}`,
        title: item.content.title,
        status: statusOf(item.status),
        assignees: item.assignees ?? [],
        ...(due ? { due } : {}),
        ...about,
        ...(about.isGoal ? { open: goals.open(item.content.number) } : {}),
      };
    });
  }

  /** `gh issue create` refuses a label that the repository does not have. */
  function ensureLabel() {
    // Without a match, gh prints nothing instead of an empty list.
    const labels = JSON.parse(gh(["label", "list", "-R", repo, "--search", GOAL_LABEL, "--limit", String(LIST_LIMIT), "--json", "name"]).trim() || "[]");
    if (!labels.some(({ name }) => same(name, GOAL_LABEL))) gh(["label", "create", GOAL_LABEL, "-R", repo, "--description", "Groups items under an outcome"]);
  }

  function numberOf(id) {
    const match = /^GH-(\d+)$/.exec(id);
    if (!match) throw new CliError(`${id} is not a GitHub issue. IDs in this project look like GH-24.`);
    return match[1];
  }

  /** The issue with this ID, as `query` asks for it. */
  function lookUp(query, id, ...more) {
    let answer;
    try {
      answer = gh(["api", "graphql", "-f", `query=${query}`, "-f", `owner=${repoOwner}`, "-f", `repo=${repoName}`, "-F", `number=${numberOf(id)}`, ...more]);
    } catch (error) {
      if (/Could not resolve to an issue or pull request/i.test(error.message)) throw new CliError(`${id} does not exist in ${repo}.`);
      throw error;
    }
    const issue = JSON.parse(answer).data.repository.issueOrPullRequest;
    // Issues and pull requests share one series of numbers.
    if (issue.headRefName) throw new CliError(`${id} is not an item: number ${numberOf(id)} is the pull request for the branch ${issue.headRefName}.`);
    return issue;
  }

  /** The issue's card on this board, if it has one. */
  const cardOf = (issue) => issue.projectItems.nodes.find((node) => node.project.number === project && same(node.project.owner.login, owner));

  function read(id) {
    const issue = lookUp(ISSUE, id);
    return { issue, card: cardOf(issue) };
  }

  const me = () => gh(["api", "user", "--jq", ".login"]).trim();
  let myLogin;

  /** What GitHub sends for comments, without the hidden ones. */
  const normalizeComments = (nodes) =>
    nodes
      .filter((comment) => comment && !comment.isMinimized)
      .map((comment) => {
        // A deleted account has no author.
        const login = comment.author?.login;
        const date = comment.createdAt?.slice(0, 10);
        // My own comments are never from outside.
        const isOutside = !login || (!TEAM.has(comment.authorAssociation) && !same(login, (myLogin ??= me())));
        return { author: login || "unknown", created: isDate(date) ? date : "", text: comment.body ?? "", ...(isOutside ? { isOutside } : {}) };
      });

  /** All comments of an issue, oldest first. */
  function comments(id) {
    const nodes = [];
    for (let cursor = null; ; ) {
      const page = lookUp(COMMENTS, id, ...(cursor ? ["-f", `cursor=${cursor}`] : [])).comments;
      nodes.push(...page.nodes);
      if (!page.pageInfo.hasNextPage) break;
      cursor = page.pageInfo.endCursor;
    }
    return normalizeComments(nodes);
  }

  function openComments() {
    const issues = [];
    for (let cursor = null; ; ) {
      const page = JSON.parse(gh(["api", "graphql", "-f", `query=${OPEN_COMMENTS}`, "-f", `owner=${repoOwner}`, "-f", `repo=${repoName}`, ...(cursor ? ["-f", `cursor=${cursor}`] : [])])).data.repository.issues;
      issues.push(...page.nodes);
      if (!page.pageInfo.hasNextPage) break;
      cursor = page.pageInfo.endCursor;
    }
    return issues
      .map((issue) => ({
        id: `GH-${issue.number}`,
        title: issue.title,
        status: statusOf(cardOf(issue)?.fieldValueByName?.name),
        comments: issue.comments.pageInfo.hasPreviousPage ? comments(`GH-${issue.number}`) : normalizeComments(issue.comments.nodes),
      }))
      .filter((item) => item.comments.length > 0);
  }

  function addToBoard(url) {
    gh(["project", "item-add", String(project), "--owner", owner, "--url", url, "--format", "json"]);
  }

  function checkAccess() {
    const settings = "in .rickshaw/project.json, or ask its owner for access.";
    const noRepo = { level: "problem", text: `The repository ${repo} does not exist, or you may not see it.`, fix: `Correct "tracker.repo" ${settings}` };
    const noBoard = { level: "problem", text: `Board ${project} of ${owner} does not exist, or you may not see it.`, fix: `Correct "tracker.owner" and "tracker.project" ${settings}` };
    let data;
    try {
      data = JSON.parse(gh(["api", "graphql", "-f", `query=${ACCESS}`, "-f", `owner=${owner}`, "-F", `project=${project}`, "-f", `repoOwner=${repoOwner}`, "-f", `repo=${repoName}`])).data;
    } catch (error) {
      const found = [[/resolve to a Repository/i, noRepo], [/resolve to a ProjectV2/i, noBoard]].filter(([pattern]) => pattern.test(error.message)).map(([, problem]) => problem);
      return found.length > 0 ? found : [{ level: "problem", text: `The board could not be read: ${error.message}`, fix: "Solve what this message says, then run this again." }];
    }
    const found = [];
    if (!data.repository) found.push(noRepo);
    else if (!["ADMIN", "MAINTAIN", "WRITE", "TRIAGE"].includes(data.repository.viewerPermission)) {
      found.push({ level: "problem", text: `You may read the issues of ${repo}, but not change them.`, fix: "Ask its owner for the role Write." });
    }
    const board = data.repositoryOwner?.projectV2;
    if (!board) return [...found, noBoard];
    if (!board.viewerCanUpdate) found.push({ level: "problem", text: `You may read board ${project} of ${owner}, but not change it.`, fix: "Ask its owner for the role Write on the board." });
    if (!board.field?.options) return [...found, { level: "problem", text: `Board ${project} of ${owner} has no "Status" field with a list of choices.`, fix: "Add one in the board's settings." }];
    return [...found, ...checkStatuses(board.field.options.map((option) => option.name), columns, "The board has no column")];
  }

  return {
    check() {
      const signIn = checkSignIn(gh, { needsBoard: true });
      return signIn.level === "problem" ? [signIn] : [signIn, ...checkAccess()];
    },

    me,

    get(id) {
      const { issue, card } = read(id);
      const priorityNode = cardField(card, "Priority");
      const priority = (typeof priorityNode?.name === "string" ? priorityNode.name : typeof priorityNode?.text === "string" ? priorityNode.text : "").trim() || null;
      const dueNode = cardField(card, "Due Date");
      const due = isDate(dueNode?.date) ? dueNode.date : null;
      const labels = labelsOf(issue);
      const parent = !isGoal(issue) && issue.parent && isGoal(issue.parent) && same(issue.parent.repository.nameWithOwner, repo) ? issue.parent : null;
      return {
        id: `GH-${issue.number}`,
        title: issue.title,
        body: issue.body,
        url: issue.url,
        open: issue.state === "OPEN",
        status: statusOf(card?.fieldValueByName?.name),
        assignees: issue.assignees.nodes.map((node) => node.login),
        ...(priority ? { priority } : {}),
        ...(due ? { due } : {}),
        ...(labels.length > 0 ? { labels } : {}),
        ...(isGoal(issue) ? { isGoal: true } : {}),
        ...(parent ? { goal: { id: `GH-${parent.number}`, title: parent.title } } : {}),
      };
    },

    comments,

    addComment(id, text) {
      // Refuses pull requests, which `gh issue comment` would accept, and numbers that do not exist.
      read(id);
      gh(["issue", "comment", numberOf(id), "-R", repo, "--body-file", "-"], text);
    },

    openComments,

    list: () => listWith(readGoals()),

    unplaced() {
      const goals = readGoals();
      const placed = new Set(listWith(goals).map((item) => Number(numberOf(item.id))));
      return JSON.parse(gh(["issue", "list", "-R", repo, "--state", "open", "--limit", String(LIST_LIMIT), "--json", "number,title"]))
        .filter((issue) => !placed.has(issue.number))
        .map((issue) => ({ id: `GH-${issue.number}`, title: issue.title, ...goals.about(issue.number, placed) }));
    },

    create({ title, body, status, goal, isGoal: asGoal = false }) {
      const parent = goal && read(goal).issue.id;
      if (asGoal) ensureLabel();
      const url = gh(["issue", "create", "-R", repo, "--title", title, "--body-file", "-", ...(asGoal ? ["--label", GOAL_LABEL] : [])], body).trim();
      const id = `GH-${/\/issues\/(\d+)$/.exec(url)[1]}`;
      try {
        this.setStatus(id, status);
      } catch (error) {
        throw new CliError(`${id} was created, but could not be put on the board as ${status}. Do not create it again. Fix this, then run \`rickshaw move ${id} ${status}\`${goal ? `, and make it a sub-issue of ${goal} on GitHub` : ""}: ${error.message}`);
      }
      try {
        if (goal) gh(["api", "graphql", "-f", `query=${LINK}`, "-f", `goal=${parent}`, "-f", `url=${url}`]);
      } catch (error) {
        throw new CliError(`${id} was created as ${status}, but could not be linked to ${goal}. Do not create it again. Make it a sub-issue of ${goal} on GitHub: ${error.message}`);
      }
      return id;
    },

    claim(id) {
      gh(["issue", "edit", numberOf(id), "-R", repo, "--add-assignee", "@me"]);
    },

    release(id) {
      gh(["issue", "edit", numberOf(id), "-R", repo, "--remove-assignee", "@me"]);
    },

    setStatus(id, status) {
      let { issue, card } = read(id);
      if (!card) {
        addToBoard(issue.url);
        ({ issue, card } = read(id));
      }
      const field = card?.project.field;
      if (!field?.options) throw new CliError(`Board ${project} of ${owner} has no "Status" field with a list of choices.`);
      const option = field.options.find((choice) => choice.name === columnOf(status));
      if (!option) {
        const names = field.options.map((choice) => choice.name).join(", ");
        throw new CliError(`The board has no column "${columnOf(status)}" for ${status}. It has: ${names}. ${missingColumnAdvice(status)}`);
      }
      gh(["api", "graphql", "-f", `query=${SET_STATUS}`, "-f", `project=${card.project.id}`, "-f", `item=${card.id}`, "-f", `field=${field.id}`, "-f", `option=${option.id}`]);
      // An issue stays open until its work is live; see "Tracker adapters" in docs/architecture.md and D-003 in docs/decisions.md.
      if (issue.state === "OPEN" && (status === "Live" || status === "Dropped")) {
        gh(["issue", "close", numberOf(id), "-R", repo, "--reason", status === "Live" ? "completed" : "not planned"]);
      }
    },

    prioritize(id, { above, below }) {
      const other = above ?? below;
      const moved = read(id).card;
      const target = read(other).card;
      const all = cards();
      // A longer board is cut off, and the card before the wanted place could be in the part that is missing.
      if (all.length >= LIST_LIMIT) throw new CliError(`Board ${project} of ${owner} has ${LIST_LIMIT} cards or more, which is more than Rickshaw reads, so nothing was changed. Archive finished cards, or move the card on the board yourself.`);
      for (const [name, card] of [[id, moved], [other, target]]) {
        if (!all.some((item) => item.id === card?.id)) throw new CliError(`${name} is not on the board, or its card is archived, so nothing was changed. Restore an archived card on the board. For an item without a card: rickshaw move ${name} <status>`);
      }
      const rest = all.filter((item) => item.id !== moved.id);
      const at = rest.findIndex((item) => item.id === target.id);
      const after = above ? rest[at - 1] : rest[at];
      const before = all[all.findIndex((item) => item.id === moved.id) - 1];
      if (before?.id === after?.id) return { changed: false };
      gh(["api", "graphql", "-f", `query=${SET_POSITION}`, "-f", `project=${moved.project.id}`, "-f", `item=${moved.id}`, ...(after ? ["-f", `after=${after.id}`] : [])]);
      return { changed: true };
    },
  };
}
