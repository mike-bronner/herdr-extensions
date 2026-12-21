export const HOSTED = "agent-chat.hosted";
const SESSION = "agent-chat.session";
const SEEN = "herdr.seen";
export const CHAT = { key: "agent-chat", name: "Agent chat", icon: "mods/glass-sidebar/message-square.svg", tint: true, tile: null, color: null, shell: false, agent: true };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const text = value => typeof value === "string" && value !== "" ? value : null;

export function chatStatus(host) {
  if (host?.status === "working" || host?.status === "blocked") return host.status;
  if (host?.status !== "idle") return null;
  return Number.isInteger(host.turn) && host.turn > 0 && host.labels?.[SEEN] !== String(host.turn) ? "done" : "idle";
}

export function hostOf(terminals, hosted, pane) {
  const session = hosted !== null && typeof hosted === "object" ? hosted[pane]?.session : null;
  if (!UUID.test(session ?? "") || !Array.isArray(terminals)) return null;
  return terminals.find(t => t?.state === "live" && t.labels?.[SESSION] === session) ?? null;
}

export function withChats(panes, terminals, hosted) {
  return panes.map(p => {
    if (p.mod !== "agent-chat") return p;
    const host = hostOf(terminals, hosted, p.pane), status = chatStatus(host);
    if (!status) return p;
    return { ...p, status, program: CHAT, name: text(host.report?.title) ?? p.name, cwd: text(host.cwd) ?? p.cwd ?? null, since: Number.isFinite(host.status_ms) ? host.status_ms : null };
  });
}
