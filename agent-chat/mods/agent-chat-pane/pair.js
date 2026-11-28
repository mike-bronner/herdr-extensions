export const PANES_KEY = "agent-chat.panes";
export const LATEST_KEY = "agent-chat.latest";
export const ACTIVITY_KEY = "agent-chat.activity";

export function activityOf(record, terminal, status) {
  if (status !== "working" && status !== "blocked") return "";
  if (!record || typeof record !== "object" || Array.isArray(record) || !Object.hasOwn(record, terminal)) return "";
  const text = record[terminal];
  return typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
}

const listOf = (panes) => (Array.isArray(panes) ? panes : []).filter((p) => p && typeof p === "object");

function entries(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) return [];
  return Object.entries(record).filter(([, list]) => Array.isArray(list));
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
