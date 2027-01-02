import { CliError } from "../lib/run.mjs";

/** A tracker in memory. `today` dates the comments it posts; `as(login)` is the same tracker for another account. */
export function fakeTracker(me = "ben", { today = "2027-01-01" } = {}) {
  const items = new Map();
  const seed = ({ title, body = "", status = "Todo", assignees = [], open = true, priority, due, labels, goal, isGoal, comments = [] }) => {
    const id = `GH-${items.size + 1}`;
    items.set(id, {
      id, title, body, url: `https://tracker.example/${id}`, open, status, assignees: [...assignees],
      comments: structuredClone(comments),
      ...(priority ? { priority } : {}),
      ...(due ? { due } : {}),
      ...(labels?.length > 0 ? { labels: [...labels] } : {}),
      ...(isGoal ? { isGoal } : {}),
      ...(goal ? { goal } : {}),
    });
    return id;
  };
  const about = ({ isGoal, goal }) => (isGoal ? { isGoal } : items.get(goal)?.isGoal ? { goal } : {});
  const as = (me) => ({
    check: () => [{ level: "ok", text: "in memory" }],
    me: () => me,
    get(id) {
      const { goal, comments, ...item } = structuredClone(items.get(id));
      const parent = about(items.get(id)).goal;
      return { ...item, ...(parent ? { goal: { id: parent, title: items.get(parent).title } } : {}) };
    },
    comments: (id) => structuredClone(items.get(id).comments),
    addComment: (id, text) => void items.get(id).comments.push({ author: me, created: today, text }),
    openComments: () => [...items.values()].filter((item) => item.open && item.comments.length > 0).map(({ id, title, status, comments }) => ({ id, title, status, comments: structuredClone(comments) })),
    list: () => [...items.values()].filter((item) => item.status !== null).map(({ id, title, status, assignees, due, open, ...rest }) => ({ id, title, status, assignees: [...assignees], ...(due ? { due } : {}), ...about(rest), ...(rest.isGoal ? { open } : {}) })),
    unplaced: () => [...items.values()].filter((item) => item.status === null && item.open).map(({ id, title, ...rest }) => ({ id, title, ...about(rest) })),
    create: ({ title, body, status, goal, isGoal }) => seed({ title, body, status, goal, isGoal }),
    claim: (id) => void (items.get(id).assignees.includes(me) || items.get(id).assignees.push(me)),
    release: (id) => void (items.get(id).assignees = items.get(id).assignees.filter((login) => login !== me)),
    setStatus(id, status) {
      items.get(id).status = status;
      if (status === "Live" || status === "Dropped") items.get(id).open = false;
    },
    prioritize(id, { above, below }) {
      const other = above ?? below;
      for (const one of [id, other]) {
        if (!items.has(one)) throw new CliError(`${one} does not exist.`);
        if (items.get(one).status === null) throw new CliError(`${one} is not on the board, so nothing was changed.`);
      }
      // The order of the map is the order of the board.
      const order = [...items.keys()];
      const rest = order.filter((one) => one !== id);
      rest.splice(rest.indexOf(other) + (above ? 0 : 1), 0, id);
      if (rest.every((one, i) => one === order[i])) return { changed: false };
      const moved = rest.map((one) => [one, items.get(one)]);
      items.clear();
      for (const [one, item] of moved) items.set(one, item);
      return { changed: true };
    },
  });
  return { tracker: as(me), as, seed, rival: (id, login) => items.get(id).assignees.push(login) };
}
