export const HOSTED_KEY = "agent-chat.hosted";
export const SWITCH_KEY = "agent-chat.switch";
export const TAKEOVER_KEY = "agent-chat.takeover";
export const TAKING_KEY = "agent-chat.taking";
export const SWITCH_MS = 10000;
export const SWITCHING_MS = 120000;
export const LOOK_MS = 1000;

const listOf = (panes) => (Array.isArray(panes) ? panes : []).filter((p) => p && typeof p === "object");

const chatIds = (panes) => new Set(listOf(panes).filter((p) => p.mod === "agent-chat").map((p) => p.pane));

export function newChat(before, after) {
  const old = chatIds(before);
  const added = [...chatIds(after)].filter((pane) => !old.has(pane));
  return added.length === 1 ? added[0] : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const recordOf = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});

export function hostedOf(record, pane) {
  const entry = recordOf(record)[pane];
  return UUID.test(entry?.session ?? "") ? entry.session : null;
}

export const SESSION_LABEL = "agent-chat.session";
export const SEEN_LABEL = "herdr.seen";

export function chatHost(terminals, session) {
  if (!UUID.test(session ?? "")) return null;
  return listOf(terminals).find((entry) => entry.state === "live" && entry.labels?.[SESSION_LABEL] === session) ?? null;
}

export const unseenTurn = (host) => (Number.isInteger(host?.turn) && host.turn > 0 && host.labels?.[SEEN_LABEL] !== String(host.turn) ? host.turn : null);

export function chatStatus(host) {
  if (host?.status === "working" || host?.status === "blocked") return host.status;
  if (host?.status !== "idle") return null;
  return unseenTurn(host) === null ? "idle" : "done";
}

export function withSwitch(record, pane, session, now) {
  const fresh = Object.entries(recordOf(record)).filter(([id, entry]) => id !== pane && UUID.test(entry?.session ?? "") && Number.isFinite(entry.at) && now - entry.at >= 0 && now - entry.at < SWITCH_MS);
  return { ...Object.fromEntries(fresh), [pane]: { session, at: now } };
}

export function withTakeover(record, token, { terminal, pane, chat, machine, cwd }, now) {
  const fresh = Object.entries(recordOf(record)).filter(([id, entry]) => id !== token && UUID.test(id) && Number.isFinite(entry?.at) && now - entry.at >= 0 && now - entry.at < SWITCH_MS);
  return { ...Object.fromEntries(fresh), [token]: { terminal, pane, chat, machine, cwd, at: now } };
}

const taking = (record, now) => Object.fromEntries(Object.entries(recordOf(record)).filter(([terminal, at]) => terminal !== "" && Number.isFinite(at) && now - at >= 0 && now - at < SWITCHING_MS));
export const takingNow = (record, terminal, now) => Object.hasOwn(taking(record, now), terminal);
export const withTaking = (record, terminal, now) => ({ ...taking(record, now), [terminal]: now });
export const withoutTaking = (record, terminal, now) => Object.fromEntries(Object.entries(taking(record, now)).filter(([id]) => id !== terminal));
