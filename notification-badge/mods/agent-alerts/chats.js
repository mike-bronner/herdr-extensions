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

export function hostOf(terminals, hosted, pane) {
  const record = hosted !== null && typeof hosted === "object" && !Array.isArray(hosted) ? hosted : {};
  const session = record[pane]?.session;
  if (!UUID.test(session ?? "")) return null;
  return listOf(terminals).find((t) => t.state === "live" && t.labels?.[SESSION] === session) ?? null;
}

function tabNames(spaces) {
  const names = new Map();
  for (const space of listOf(spaces)) for (const tab of listOf(space.tabs)) names.set(tab.id, { space_name: text(space.name) ?? "", tab_name: text(tab.name) ?? "" });
  return names;
}

export function chatAgents({ panes, terminals, hosted, spaces }) {
  const names = tabNames(spaces);
  const taken = new Set();
  return listOf(panes).filter((p) => p.mod === CHAT_MOD).flatMap((p) => {
    const host = hostOf(terminals, hosted, p.pane);
    const status = chatStatus(host);
    const address = text(host?.address);
    if (!status || !address || taken.has(address)) return [];
    taken.add(address);
    return [{
      address,
      status,
      chat: true,
      pane: p.pane,
      tab: p.tab,
      ...(names.get(p.tab) ?? { space_name: "", tab_name: "" }),
      title: text(host.report?.title) ?? text(p.name) ?? NAME,
      pane_name: text(p.name),
      program: { name: NAME },
    }];
  });
}

export function withChats(agents, chats) {
  const list = Array.isArray(agents) ? agents : [];
  const listed = new Set(list.map((a) => a?.address).filter(Boolean));
  return [...list, ...chats.filter((c) => !listed.has(c.address))];
}
