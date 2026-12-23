// GitHub issues on a Projects board, through the GitHub CLI.
import { STATUSES, missingColumnAdvice } from "../config.mjs";
import { CliError, run } from "../run.mjs";

const ISSUE = `query($owner: String!, $repo: String!, $number: Int!) {
  repository(owner: $owner, name: $repo) {
    issueOrPullRequest(number: $number) {
      ... on PullRequest { headRefName }
      ... on Issue {
        number title body url state
        assignees(first: 20) { nodes { login } }
        projectItems(first: 50) {
          nodes {
            id
            project {
              id number
              owner { ... on Organization { login } ... on User { login } }
              field(name: "Status") { ... on ProjectV2SingleSelectField { id options { id name } } }
            }
            fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } }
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

const LIST_LIMIT = 1000;

/** @param gh runs the GitHub CLI and returns its output; tests pass their own. */
export function githubProjects({ owner, repo, project, columns = {} }, gh = (args, input) => run("gh", args, { input }).out) {
  const [repoOwner, repoName] = repo.split("/");
  const columnOf = (status) => columns[status] ?? status;
  const statusOf = (column) => STATUSES.find((status) => columnOf(status) === column) ?? null;
  const same = (a, b) => a?.toLowerCase() === b.toLowerCase();

  function numberOf(id) {
    const match = /^GH-(\d+)$/.exec(id);
    if (!match) throw new CliError(`${id} is not a GitHub issue. IDs in this project look like GH-24.`);
    return match[1];
  }

  function read(id) {
    let answer;
    try {
      answer = gh(["api", "graphql", "-f", `query=${ISSUE}`, "-f", `owner=${repoOwner}`, "-f", `repo=${repoName}`, "-F", `number=${numberOf(id)}`]);
    } catch (error) {
      if (/Could not resolve to an issue or pull request/i.test(error.message)) throw new CliError(`${id} does not exist in ${repo}.`);
      throw error;
    }
    const issue = JSON.parse(answer).data.repository.issueOrPullRequest;
    // Issues and pull requests share one series of numbers.
    if (issue.headRefName) throw new CliError(`${id} is not an item: number ${numberOf(id)} is the pull request for the branch ${issue.headRefName}.`);
    const card = issue.projectItems.nodes.find((node) => node.project.number === project && same(node.project.owner.login, owner));
    return { issue, card };
  }

  function addToBoard(url) {
    gh(["project", "item-add", String(project), "--owner", owner, "--url", url, "--format", "json"]);
  }

  return {
    me: () => gh(["api", "user", "--jq", ".login"]).trim(),

    get(id) {
      const { issue, card } = read(id);
      return {
        id: `GH-${issue.number}`,
        title: issue.title,
        body: issue.body,
        url: issue.url,
        open: issue.state === "OPEN",
        status: statusOf(card?.fieldValueByName?.name),
        assignees: issue.assignees.nodes.map((node) => node.login),
      };
    },

    list() {
      const answer = gh(["project", "item-list", String(project), "--owner", owner, "--limit", String(LIST_LIMIT), "--format", "json"]);
      return JSON.parse(answer)
        .items.filter((item) => item.content?.type === "Issue" && same(item.content.repository, repo))
        .map((item) => ({
          id: `GH-${item.content.number}`,
          title: item.content.title,
          status: statusOf(item.status),
          assignees: item.assignees ?? [],
        }));
    },

    unplaced() {
      const placed = new Set(this.list().map((item) => item.id));
      return JSON.parse(gh(["issue", "list", "-R", repo, "--state", "open", "--limit", String(LIST_LIMIT), "--json", "number,title"]))
        .map((issue) => ({ id: `GH-${issue.number}`, title: issue.title }))
        .filter((issue) => !placed.has(issue.id));
    },

    create({ title, body, status }) {
      const url = gh(["issue", "create", "-R", repo, "--title", title, "--body-file", "-"], body).trim();
      const id = `GH-${/\/issues\/(\d+)$/.exec(url)[1]}`;
      try {
        this.setStatus(id, status);
      } catch (error) {
        throw new CliError(`${id} was created, but could not be put on the board as ${status}. Do not create it again. Fix this, then run \`rickshaw move ${id} ${status}\`: ${error.message}`);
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
      // An issue stays open until its work is live; see "Tracker adapters" in the design.
      if (issue.state === "OPEN" && (status === "Live" || status === "Dropped")) {
        gh(["issue", "close", numberOf(id), "-R", repo, "--reason", status === "Live" ? "completed" : "not planned"]);
      }
    },
  };
}
