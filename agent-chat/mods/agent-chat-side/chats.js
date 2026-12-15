export const HOSTED_KEY = "agent-chat.hosted";
export const SESSION_LABEL = "agent-chat.session";
export const SEEN_LABEL = "herdr.seen";
export const CHAT_PROGRAM = { key: "agent-chat", name: "Agent chat", icon: "mods/agent-chat-side/message-square.svg", tint: true, tile: null, color: null, shell: false, agent: true };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);
const recordOf = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
const text = (value) => (typeof value === "string" && value !== "" ? value : null);

export function hostedOf(record, pane) {
  const session = recordOf(record)[pane]?.session;
  return UUID.test(session ?? "") ? session : null;
}

export function chatHost(terminals, session) {
  if (!UUID.test(session ?? "")) return null;
  return listOf(terminals).find((entry) => entry.state === "live" && entry.labels?.[SESSION_LABEL] === session) ?? null;
}

const unseenTurn = (host) => Number.isInteger(host?.turn) && host.turn > 0 && host.labels?.[SEEN_LABEL] !== String(host.turn);

export function chatStatus(host) {
  if (host?.status === "working" || host?.status === "blocked") return host.status;
  if (host?.status !== "idle") return null;
  return unseenTurn(host) ? "done" : "idle";
}

function placeOf({ panes, spaces }) {
  const tabs = new Map();
  listOf(spaces).forEach((space, s) => listOf(space.tabs).forEach((tab, t) => tabs.set(tab.id, { space, tab, at: [s, t] })));
  const order = new Map(listOf(panes).map((p, i) => [p.pane, i]));
  return (pane, tab) => {
    const found = tabs.get(tab);
    return found ? { ...found, at: [...found.at, order.get(pane) ?? Infinity] } : null;
  };
}

const before = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

export function chatAgents({ panes, terminals, spaces, hosted }) {
  const place = placeOf({ panes, spaces });
  return listOf(panes).filter((p) => p.mod === "agent-chat").flatMap((p) => {
    const host = chatHost(terminals, hostedOf(hosted, p.pane));
    const status = chatStatus(host);
    const where = place(p.pane, p.tab);
    if (!status || !where || !text(host.address)) return [];
    return [{
      address: host.address,
      pane: p.pane,
      space: where.space.id,
      space_name: where.space.name ?? "",
      tab: where.tab.id,
      tab_index: where.tab.index ?? where.at[1] + 1,
      tab_name: where.tab.name ?? "",
      status,
      since: Number.isFinite(host.status_ms) ? host.status_ms : null,
      app: "agent-chat",
      program: CHAT_PROGRAM,
      title: text(host.report?.title) ?? text(p.name) ?? text(p.title) ?? CHAT_PROGRAM.name,
      pane_name: text(p.name),
      seq: 0,
      pinned: Boolean(host.labels?.["herdr.pinned"]),
      focused: Boolean(p.focused),
      at: where.at,
    }];
  });
}

export function withChats(agents, live) {
  const list = listOf(agents);
  const chats = chatAgents(live);
  if (!chats.length) return list;
  const place = placeOf(live);
  const keyed = list.map((agent) => ({ agent, at: place(agent.pane, agent.tab)?.at ?? null }));
  for (const { at, ...chat } of chats) {
    let index = keyed.findLastIndex((item) => item.at && before(item.at, at) <= 0) + 1;
    if (index === 0) {
      const first = keyed.findIndex((item) => item.at);
      index = first === -1 ? keyed.length : first;
    }
    keyed.splice(index, 0, { agent: chat, at });
  }
  return keyed.map(({ agent }) => agent);
}
