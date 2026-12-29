const FINISHED = new Set(["done", "idle"]);
const HEADLINES = { blocked: "needs you", finished: "finished" };
const UNREADABLE_START = /^[\s[({"<\\-]+/u;

export function topLevelAgents(agents, terminals) {
  const children = new Set();
  for (const terminal of terminals ?? []) if (terminal?.parent) children.add(terminal.address);
  return (agents ?? []).filter((a) => a?.address && !children.has(a.address));
}

const BADGED = new Set(["blocked", "done"]);

export const badgeCount = (agents, terminals) => topLevelAgents(agents, terminals).filter((a) => BADGED.has(a.status)).length;

export const SIDEBAR_ORDER = "glass-sidebar.needs-you";

function placeOf({ panes, spaces } = {}) {
  const tabs = new Map();
  (Array.isArray(spaces) ? spaces : []).forEach((space, s) => (Array.isArray(space?.tabs) ? space.tabs : []).forEach((tab, t) => tabs.set(tab?.id, [s, t])));
  const order = new Map((Array.isArray(panes) ? panes : []).map((p, i) => [p?.pane, i]));
  return (agent) => [...(tabs.get(agent.tab) ?? [Infinity, Infinity]), order.get(agent.pane) ?? Infinity];
}

function firstOf(list, shown, live) {
  for (const pane of Array.isArray(shown) ? shown : []) {
    const found = list.find((a) => a.pane === pane || (Array.isArray(a.panes) && a.panes.includes(pane)));
    if (found) return found;
  }
  const rank = placeOf(live);
  const order = (a, b) => {
    const [x, y] = [rank(a), rank(b)];
    const i = x.findIndex((n, k) => n !== y[k]);
    return i === -1 ? 0 : x[i] < y[i] ? -1 : 1;
  };
  return [...list].sort(order)[0] ?? null;
}

const holds = (agent, focus) =>
  (focus?.pane != null && (agent.pane === focus.pane || (Array.isArray(agent.panes) && agent.panes.includes(focus.pane)))) || (focus?.terminal != null && agent.address === focus.terminal);

export function dockTarget(agents, terminals, shown, live, focus) {
  const top = topLevelAgents(agents, terminals);
  const blocked = firstOf(top.filter((a) => a.status === "blocked"), shown, live);
  if (blocked) return blocked;
  const done = top.filter((a) => a.status === "done");
  return done.some((a) => holds(a, focus)) ? null : firstOf(done, null, live);
}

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
