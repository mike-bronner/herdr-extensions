export const HOSTED_KEY = "agent-chat.hosted";
export const RESUME_KEY = "agent-chat.resume";
export const SESSION_LABEL = "agent-chat.session";
export const SEEN_LABEL = "herdr.seen";
export const CHAT_PROGRAM = { key: "agent-chat", name: "Agent chat", icon: "mods/agent-inbox/message-square.svg", tint: true, tile: null, color: null, shell: false, agent: true };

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

const chatRow = (p, where, fields) => ({
  pane: p.pane,
  space: where.space.id,
  space_name: where.space.name ?? "",
  tab: where.tab.id,
  tab_index: where.tab.index ?? where.at[1] + 1,
  tab_name: where.tab.name ?? "",
  app: "agent-chat",
  program: CHAT_PROGRAM,
  pane_name: text(p.name),
  seq: 0,
  focused: Boolean(p.focused),
  at: where.at,
  ...fields,
});

export function chatAgents({ panes, terminals, spaces, hosted }) {
  const place = placeOf({ panes, spaces });
  return listOf(panes).filter((p) => p.mod === "agent-chat").flatMap((p) => {
    const host = chatHost(terminals, hostedOf(hosted, p.pane));
    const status = chatStatus(host);
    const where = place(p.pane, p.tab);
    if (!status || !where || !text(host.address)) return [];
    return [chatRow(p, where, {
      address: host.address,
      status,
      since: Number.isFinite(host.status_ms) ? host.status_ms : null,
      title: text(host.report?.title) ?? text(p.name) ?? text(p.title) ?? CHAT_PROGRAM.name,
      pinned: Boolean(host.labels?.["herdr.pinned"]),
    })];
  });
}

const KEEP_MS = 30 * 86400000;

export function seenChats(seen, { panes, terminals, hosted }, now) {
  const record = recordOf(seen);
  const next = {};
  const open = new Set();
  for (const p of listOf(panes).filter((p) => p.mod === "agent-chat")) {
    open.add(p.pane);
    const session = hostedOf(hosted, p.pane);
    const before = recordOf(record[p.pane]);
    const host = chatHost(terminals, session);
    if (host) next[p.pane] = { session, title: text(host.report?.title) ?? (before.session === session ? text(before.title) : null) };
    else if (UUID.test(before.session ?? "")) next[p.pane] = { session: before.session, title: text(before.title) };
  }
  for (const [pane, entry] of Object.entries(record)) {
    if (open.has(pane) || !UUID.test(entry?.session ?? "")) continue;
    const gone = Number.isFinite(entry.gone) ? entry.gone : now;
    if (now - gone <= KEEP_MS) next[pane] = { session: entry.session, title: text(entry.title), gone };
  }
  return next;
}

export function endedChats({ panes, terminals, spaces, hosted }, seen) {
  const place = placeOf({ panes, spaces });
  const record = recordOf(seen);
  return listOf(panes).filter((p) => p.mod === "agent-chat").flatMap((p) => {
    const session = hostedOf(hosted, p.pane);
    const kept = recordOf(record[p.pane]);
    const where = place(p.pane, p.tab);
    if (!session || kept.session !== session || recordOf(hosted)[p.pane].machine !== null || chatHost(terminals, session) || !where) return [];
    return [chatRow(p, where, {
      address: `ended:${p.pane}`,
      status: "ended",
      since: null,
      title: text(kept.title) ?? text(p.name) ?? CHAT_PROGRAM.name,
      pinned: false,
    })];
  });
}

export function withChats(agents, live, seen = {}) {
  const list = listOf(agents);
  const chats = [...chatAgents(live), ...endedChats(live, seen)];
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
