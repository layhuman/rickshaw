// The text the user pastes into a worker, or the lead passes to one it starts.

function introduction({ part }) {
  return `You are the worker for part ${part.number} of ${part.id}.`;
}

function where({ part, worktree, install }) {
  if (worktree) return `Work in ${worktree}, which is already on branch ${part.name}.`;
  const setup = install ? ` and then \`${install}\`` : "";
  return `Work in a git worktree of your own, never in the lead's checkout. In it, run \`git switch ${part.name}\`${setup}. If git says the branch is in use elsewhere, stop and tell the user.`;
}

const ENDING = `When it is finished and committed, run \`rickshaw done\`. If anything is unclear, run \`rickshaw blocked "<question>"\` and stop. Never merge or push.`;

/** For a worker nobody is watching, whose tool refuses instead of asking. */
export const UNATTENDED = `
Nobody can answer you while you work. Commands outside a fixed list are refused, and one refused piece refuses the whole line. So run one plain command at a time, exactly as written here, without adding "; echo ...", redirects or substitutions. A refusal is about that line only: run the plain command by itself before you conclude that something is not allowed.`;

export function startPrompt(context) {
  const { part, itemFile } = context;
  return `${introduction(context)} ${where(context)}
Follow .agents/skills/rickshaw-worker/SKILL.md. Your brief is "Part ${part.number}" under "Plan" in ${itemFile}. Do only that part.
${ENDING}`;
}

export function returnPrompt(context) {
  const { part, itemFile, text } = context;
  return `${introduction(context)} ${where(context)}
Your brief is "Part ${part.number}" under "Plan" in ${itemFile}, and the lead has sent the part back with this:

${text.trim()}

Deal with every point in new commits. ${ENDING}`;
}
