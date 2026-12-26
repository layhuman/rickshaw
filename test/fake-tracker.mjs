/** A tracker in memory. */
export function fakeTracker(me = "ben") {
  const items = new Map();
  const seed = ({ title, body = "", status = "Todo", assignees = [], open = true, priority, due, labels }) => {
    const id = `GH-${items.size + 1}`;
    items.set(id, {
      id, title, body, url: `https://tracker.example/${id}`, open, status, assignees: [...assignees],
      ...(priority ? { priority } : {}),
      ...(due ? { due } : {}),
      ...(labels?.length > 0 ? { labels: [...labels] } : {}),
    });
    return id;
  };
  const tracker = {
    check: () => [{ level: "ok", text: "in memory" }],
    me: () => me,
    get: (id) => structuredClone(items.get(id)),
    list: () => [...items.values()].filter((item) => item.status !== null).map(({ id, title, status, assignees, due }) => ({ id, title, status, assignees: [...assignees], ...(due ? { due } : {}) })),
    unplaced: () => [...items.values()].filter((item) => item.status === null && item.open).map(({ id, title }) => ({ id, title })),
    create: ({ title, body, status }) => seed({ title, body, status }),
    claim: (id) => void (items.get(id).assignees.includes(me) || items.get(id).assignees.push(me)),
    release: (id) => void (items.get(id).assignees = items.get(id).assignees.filter((login) => login !== me)),
    setStatus(id, status) {
      items.get(id).status = status;
      if (status === "Live" || status === "Dropped") items.get(id).open = false;
    },
  };
  return { tracker, seed, rival: (id, login) => items.get(id).assignees.push(login) };
}
