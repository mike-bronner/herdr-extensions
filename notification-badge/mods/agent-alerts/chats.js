export const HOSTED = "agent-chat.hosted";
const CHAT_MOD = "agent-chat";
const SESSION = "agent-chat.session";
const SEEN = "herdr.seen";
const NAME = "Agent chat";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);
const text = (value) => (typeof value === "string" && value.trim() !== "" ? value : null);

export function chatStatus(host) {
  if (host?.status === "working" || host?.status === "blocked") return host.status;
  if (host?.status !== "idle") return null;
  return Number.isInteger(host.turn) && host.turn > 0 && host.labels?.[SEEN] !== String(host.turn) ? "done" : "idle";
}

function sessionOf(hosted, pane) {
  try {
    if (hosted === null || typeof hosted !== "object" || Array.isArray(hosted) || !Object.hasOwn(hosted, pane)) return null;
    const session = hosted[pane]?.session;
    return typeof session === "string" && UUID.test(session) ? session : null;
  } catch {
    return null;
  }
}

export function hostOf(terminals, hosted, pane) {
  const session = sessionOf(hosted, pane);
  if (!session) return null;
  return listOf(terminals).find((t) => t.state === "live" && t.labels?.[SESSION] === session) ?? null;
}

function tabNames(spaces) {
  const names = new Map();
  for (const space of listOf(spaces)) for (const tab of listOf(space.tabs)) names.set(tab.id, { space_name: text(space.name) ?? "", tab_name: text(tab.name) ?? "" });
  return names;
}

export function chatAgents({ panes, terminals, hosted, spaces }) {
  const names = tabNames(spaces);
  const rows = new Map();
  for (const p of listOf(panes).filter((p) => p.mod === CHAT_MOD)) {
    const host = hostOf(terminals, hosted, p.pane);
    const status = chatStatus(host);
    const address = text(host?.address);
    if (!status || !address) continue;
    const row = rows.get(address);
    if (row) {
      if (!row.tabs.includes(p.tab)) row.tabs.push(p.tab);
      continue;
    }
    rows.set(address, {
      address,
      status,
      chat: true,
      pane: p.pane,
      tab: p.tab,
      tabs: [p.tab],
      ...(names.get(p.tab) ?? { space_name: "", tab_name: "" }),
      title: text(host.report?.title) ?? text(p.name) ?? NAME,
      pane_name: text(p.name),
      program: { name: NAME },
    });
  }
  return [...rows.values()];
}

function placeOf({ panes, spaces } = {}) {
  const tabs = new Map();
  listOf(spaces).forEach((space, s) => listOf(space.tabs).forEach((tab, t) => tabs.set(tab.id, [s, t])));
  const order = new Map(listOf(panes).map((p, i) => [p.pane, i]));
  return (item) => {
    const at = tabs.get(item?.tab);
    return at ? [...at, order.get(item.pane) ?? order.size] : null;
  };
}

const before = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

export function withChats(agents, chats, live) {
  const place = placeOf(live);
  const keyed = (Array.isArray(agents) ? agents : []).map((agent) => ({ agent, at: place(agent) }));
  const listed = new Set(keyed.map(({ agent }) => agent?.address).filter(Boolean));
  for (const chat of chats.filter((c) => !listed.has(c.address))) {
    const at = place(chat);
    let index = at ? keyed.findLastIndex((item) => item.at && before(item.at, at) <= 0) + 1 : keyed.length;
    if (at && index === 0) {
      const first = keyed.findIndex((item) => item.at);
      index = first === -1 ? keyed.length : first;
    }
    keyed.splice(index, 0, { agent: chat, at });
  }
  return keyed.map(({ agent }) => agent);
}
