const FINISHED = new Set(["done", "idle"]);
const HEADLINES = { blocked: "needs you", finished: "finished" };
const UNREADABLE_START = /^[\s[({"<\\-]+/u;

export function topLevelAgents(agents, terminals) {
  const children = new Set();
  for (const terminal of terminals ?? []) if (terminal?.parent) children.add(terminal.address);
  return (agents ?? []).filter((a) => a?.address && !children.has(a.address));
}

export const waiting = (agents, terminals) => topLevelAgents(agents, terminals).filter((a) => a.status === "blocked");

export const needsYou = (agents, terminals) => waiting(agents, terminals).length;

export const badgeText = (count) => (count > 0 ? String(count) : null);

export const focusOf = (agent) => (agent.chat ? ["pane.focus", { pane: agent.pane }] : ["agent.focus", { terminal: agent.address }]);

export const bannerKey = (status, focus) => JSON.stringify([status, focus]);

function alertKind(was, now) {
  if (was === now) return null;
  if (now === "blocked") return "blocked";
  return was === "working" && FINISHED.has(now) ? "finished" : null;
}

export const readable = (text) => String(text ?? "").replace(UNREADABLE_START, "");

export function bannerText(agent, kind) {
  const program = readable(agent.program?.name) || readable(agent.app) || "Agent";
  return {
    title: `${program} ${HEADLINES[kind]}`,
    subtitle: [agent.space_name, agent.tab_name].map(readable).filter(Boolean).join(" › "),
    body: [agent.title, agent.pane_name, agent.address].map(readable).find(Boolean) ?? program,
  };
}

export function compare(before, agents, terminals, herdrActive) {
  const statuses = new Map();
  const keys = new Map();
  const alerts = [];
  for (const agent of topLevelAgents(agents, terminals)) {
    statuses.set(agent.address, agent.status);
    keys.set(agent.address, bannerKey(agent.status, focusOf(agent)));
    const kind = before && !herdrActive ? alertKind(before.get(agent.address), agent.status) : null;
    if (kind) alerts.push({ ...bannerText(agent, kind), address: agent.address, status: agent.status, focus: focusOf(agent) });
  }
  return { statuses, keys, alerts };
}

export function movedOn(banners, keys) {
  return [...banners].filter(([address, key]) => keys.get(address) !== key).map(([address]) => address);
}

export const quote = (text) => `'${String(text).replaceAll("'", `'"'"'`)}'`;
