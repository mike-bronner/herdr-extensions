export const CHAT_MOD = "agent-chat";
export const HOSTED = "agent-chat.hosted";
const SESSION = "agent-chat.session";
const SEEN = "herdr.seen";
const FALLBACK = "Agent chat";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const text = value => typeof value === "string" && value.trim() !== "" ? value : null;

function chatStatus(host) {
  if (host?.status === "working" || host?.status === "blocked") return host.status;
  if (host?.status !== "idle") return null;
  return Number.isInteger(host.turn) && host.turn > 0 && host.labels?.[SEEN] !== String(host.turn) ? "done" : "idle";
}

export function chatOf(p, terminals, hosted) {
  const session = hosted !== null && typeof hosted === "object" ? hosted[p.pane]?.session : null;
  const known = UUID.test(session ?? "") && Array.isArray(terminals) ? terminals.filter(t => t?.labels?.[SESSION] === session) : [];
  const host = known.find(t => t.state === "live") ?? null;
  const title = text(host?.report?.title) ?? text(p.name) ?? known.map(t => text(t.report?.title)).find(Boolean)
    ?? (p.title !== p.mod ? text(p.title) : null) ?? FALLBACK;
  return { title, status: chatStatus(host) };
}
