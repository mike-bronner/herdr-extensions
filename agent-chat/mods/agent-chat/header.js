import { HOSTED_KEY, SWITCH_KEY, chatHost, chatStatus, hostedOf, withSwitch } from "./pair.js";
import { takeTerminal } from "./keeper.js";

export const MOD = "agent-chat";
export const PUBLISHERS = "glass.header.publishers";
export const MINE_KEY = "agent-chat.header-panes";
export const CLAIMS_KEY = "agent-chat.header-clicks";
export const HEADER_MS = 250;
export const LEASE_MS = 30000;
export const RENEW_MS = 10000;
export const controlsKey = (pane) => `glass.header.controls.${MOD}.${pane}`;
export const clickKey = (pane) => `glass.header.click.${MOD}.${pane}`;

export const CHAT = { id: "chat", icon: "mods/agent-chat/message-square.svg", tooltip: "Continue in chat", action: "show-chat" };
export const TERMINAL = { id: "terminal", icon: "mods/agent-chat/terminal.svg", tooltip: "Continue in a terminal", action: "show-terminal" };
export const MARKS = {
  working: { id: "status", icon: "mods/workspace-chrome/spinner.svg", spin: true, tone: "working", tooltip: "Working" },
  blocked: { id: "status", label: "Needs you", tone: "blocked", tooltip: "Claude waits for you" },
  done: { id: "status", icon: "mods/agent-chat/done.svg", tone: "done", tooltip: "Done" },
};

const listOf = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && typeof item === "object") : []);
const textList = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
const recordOf = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : {});
const text = (value) => typeof value === "string" && value !== "";
const said = (error) => String(error?.message ?? error);

export function glassHeader(node) {
  if (Array.isArray(node)) return node.some(glassHeader);
  if (node === null || typeof node !== "object") return false;
  if (node.header?.content?.mod === "glass") return true;
  return Object.values(node).some(glassHeader);
}

export function shown(panes, spaces, pane) {
  const p = listOf(panes).find((item) => item.pane === pane);
  const tab = listOf(spaces).find((space) => space.active)?.tabs?.find((item) => item?.id === p?.tab);
  return Boolean(tab?.active && (!tab.zoomed || p.zoomed));
}

export function controlsOf(p, hosted, terminals) {
  if (p.mod === MOD) {
    const session = hostedOf(hosted, p.pane);
    if (!session) return [];
    const mark = MARKS[chatStatus(chatHost(terminals, session))];
    return mark ? [mark, TERMINAL] : [TERMINAL];
  }
  return text(p.terminal) ? [CHAT] : [];
}

const clickOf = (value) => {
  const record = recordOf(value);
  return text(record.id) ? record : null;
};

const sameControls = (entry, controls) => JSON.stringify(entry?.controls) === JSON.stringify(controls);

export function createHeader(io, own = null) {
  const handled = new Map();

  function sweep(live) {
    const before = textList(io.shared(MINE_KEY));
    const gone = before.filter((pane) => !live.has(pane));
    for (const pane of gone) {
      if (io.shared(controlsKey(pane)) != null) io.setShared(controlsKey(pane), null);
      if (io.shared(clickKey(pane)) != null) io.setShared(clickKey(pane), null);
    }
    if (gone.length) io.setShared(MINE_KEY, before.filter((pane) => live.has(pane)));
  }

  function publish(pane, controls) {
    const names = textList(io.shared(PUBLISHERS));
    if (!names.includes(MOD)) io.setShared(PUBLISHERS, [...names, MOD]);
    const mine = textList(io.shared(MINE_KEY));
    if (!mine.includes(pane)) io.setShared(MINE_KEY, [...mine, pane]);
    io.setShared(controlsKey(pane), { expires: io.now() + LEASE_MS, controls });
  }

  function claim(pane, id, live) {
    const claims = recordOf(io.shared(CLAIMS_KEY));
    if (claims[pane] === id) return false;
    const kept = Object.entries(claims).filter(([other]) => other !== pane && live.has(other));
    io.setShared(CLAIMS_KEY, { ...Object.fromEntries(kept), [pane]: id });
    return true;
  }

  function terminalInPlace(pane) {
    const session = hostedOf(io.shared(HOSTED_KEY), pane);
    if (!session) return;
    io.setShared(SWITCH_KEY, withSwitch(io.shared(SWITCH_KEY), pane, session, io.now()));
    try {
      io.run("agent-chat.switch");
    } catch (error) {
      io.notify(`Herdr could not reach the chat: ${said(error)}`);
    }
  }

  function act(p, record, live) {
    const offered = controlsOf(p, io.shared(HOSTED_KEY), io.terminals()).find((control) => control.action === record.action);
    if (!offered || !claim(p.pane, record.id, live)) return;
    if (offered === CHAT) takeTerminal(p, io, false).catch((error) => io.notify(`Herdr could not open a chat pane: ${said(error)}`));
    if (offered === TERMINAL) terminalInPlace(p.pane);
  }

  function clicks(p, live) {
    const record = clickOf(io.shared(clickKey(p.pane)));
    const fresh = handled.has(p.pane) && record !== null && record.id !== handled.get(p.pane);
    handled.set(p.pane, record?.id);
    if (fresh) act(p, record, live);
  }

  function renew(p, panes, spaces, on) {
    if (!on || !shown(panes, spaces, p.pane)) return;
    const controls = controlsOf(p, io.shared(HOSTED_KEY), io.terminals());
    const entry = io.shared(controlsKey(p.pane));
    if (!controls.length) {
      if (entry != null) io.setShared(controlsKey(p.pane), null);
      return;
    }
    const left = Number.isFinite(entry?.expires) ? entry.expires - io.now() : -1;
    if (sameControls(entry, controls) && left > LEASE_MS - RENEW_MS) return;
    publish(p.pane, controls);
  }

  return {
    step() {
      const panes = listOf(io.panes());
      const live = new Set(panes.map((p) => p.pane));
      for (const pane of [...handled.keys()]) if (!live.has(pane)) handled.delete(pane);
      const visible = io.window()?.visible === true;
      if (visible) sweep(live);
      const spaces = io.spaces();
      const on = visible && glassHeader(io.layout());
      for (const p of panes) {
        if (own !== null && p.pane !== own) continue;
        clicks(p, live);
        renew(p, panes, spaces, on);
      }
    },
    close() {
      const panes = own !== null ? [own] : textList(io.shared(MINE_KEY));
      for (const pane of panes) if (io.shared(controlsKey(pane)) != null) io.setShared(controlsKey(pane), null);
    },
  };
}
