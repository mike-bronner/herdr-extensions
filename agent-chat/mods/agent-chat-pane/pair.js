export const PANES_KEY = "agent-chat.panes";
export const LATEST_KEY = "agent-chat.latest";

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
