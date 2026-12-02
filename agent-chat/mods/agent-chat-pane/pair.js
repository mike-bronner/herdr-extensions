export const PANES_KEY = "agent-chat.panes";
export const LATEST_KEY = "agent-chat.latest";
export const HOSTED_KEY = "agent-chat.hosted";
export const SWITCH_KEY = "agent-chat.switch";
export const TAKEOVER_KEY = "agent-chat.takeover";
export const TAKING_KEY = "agent-chat.taking";
export const SWITCH_MS = 10000;
export const SWITCHING_MS = 120000;

const listOf = (panes) => (Array.isArray(panes) ? panes : []).filter((p) => p && typeof p === "object");

function entries(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return [];
  return Object.entries(record).filter(([, list]) => Array.isArray(list));
}

const LOCAL_TERMINAL = /^[A-Za-z0-9_-]{1,128}$/;

export const localTerminal = (terminal) => typeof terminal === "string" && LOCAL_TERMINAL.test(terminal);

const chatIds = (panes) => new Set(listOf(panes).filter((p) => p.mod === "agent-chat").map((p) => p.pane));

export function newChat(before, after) {
  const old = chatIds(before);
  const added = [...chatIds(after)].filter((pane) => !old.has(pane));
  return added.length === 1 ? added[0] : null;
}

export function withChat(record, panes, terminal, pane) {
  const live = chatIds(panes);
  const kept = Object.fromEntries(entries(record).map(([owner, ids]) => [owner, ids.filter((id) => live.has(id) && id !== pane)]).filter(([owner, ids]) => localTerminal(owner) && ids.length));
  return { ...kept, [terminal]: [...(kept[terminal] ?? []), pane] };
}

export function pairOf(panes, record, pane) {
  const list = listOf(panes);
  const me = list.find((p) => p.pane === pane);
  if (!me) return null;
  const inTab = (p) => p.tab === me.tab;
  if (me.mod === "agent-chat") {
    const owner = entries(record).find(([, ids]) => ids.includes(me.pane))?.[0];
    const terminal = owner && list.find((p) => inTab(p) && p.terminal === owner && !p.mod);
    return terminal ? { terminal, chat: me } : null;
  }
  if (!me.terminal) return null;
  const ids = entries(record).find(([owner]) => owner === me.terminal)?.[1] ?? [];
  const chat = list.find((p) => inTab(p) && p.mod === "agent-chat" && ids.includes(p.pane));
  return chat ? { terminal: me, chat } : null;
}

export function shownOf(pair) {
  if (pair.chat.zoomed) return "chat";
  return pair.terminal.zoomed ? "terminal" : null;
}

export function nextView(pair, focusedPane) {
  const shown = shownOf(pair) ?? (focusedPane === pair.chat.pane ? "chat" : "terminal");
  return shown === "chat" ? "terminal" : "chat";
}

export function switchCommand(pair, view) {
  const target = pair[view];
  return target.zoomed ? ["pane.focus", { pane: target.pane }] : ["pane.zoom", { pane: target.pane }];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const recordOf = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});

export function hostedOf(record, pane) {
  const entry = recordOf(record)[pane];
  return UUID.test(entry?.session ?? "") ? entry.session : null;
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
