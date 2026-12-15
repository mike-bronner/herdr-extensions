import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

const element = `
const make = () => {
  let id = null;
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      return (...args) => {
        if (k === "id") { id = args[0]; globalThis.ids.push(id); }
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) globalThis.drawn.push([id, String(args[0])]);
        if (k === "on_click") globalThis.clicks.set(id, args[0]);
        return el;
      };
    },
    apply: () => el,
  });
  return el;
};
`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => make(); export const svg = (path) => { globalThis.icons.push(path); return make(); }; export const image = (path) => { globalThis.icons.push(path); return make(); };`,
  "gpui-base": `${element} export const h_flex = () => make(); export const v_flex = () => make(); export const ScrollHandle = { new: () => ({}) };`,
  herdr: ["agents", "terminals", "panes", "focused", "spaces", "hc", "run", "shared", "setShared", "setAgentOrder", "window", "layoutOptions", "checking", "keys", "layout", "openOverlay", "props", "theme", "updates", "closeOverlay", "exec", "machines", "watchFolder"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const memory = new Map();
globalThis.localStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)) };

const chats = await import("../mods/agent-chat-side/chats.js");
const pair = await import("../mods/agent-chat-pane/pair.js");
const { AgentList, allAgents } = await import("../mods/agent-chat-side/agents.js");
const { default: SheetSide } = await import("../mods/agent-chat-side/main.js");
const { CHAT_PROGRAM, HOSTED_KEY, SESSION_LABEL, SEEN_LABEL, chatAgents, chatHost, chatStatus, hostedOf, withChats } = chats;

const SESSION = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const OTHER = "0b7e7a52-3c1d-4f0e-8a6b-2d9c4e1f5a37";
const claude = { key: "claude", name: "Claude Code", agent: true, icon: "icons/claude.svg", tint: false };
const host = (extra = {}) => ({ address: "t9", state: "live", labels: { [SESSION_LABEL]: SESSION }, status: "working", turn: 1, status_ms: 1000, report: { app: "agent-chat", state: "working", title: "Fix the checkout test" }, ...extra });
const agent = (extra = {}) => ({ address: "t1", pane: "p1", space: "s1", space_name: "acme-shop", tab: "tab1", tab_index: 1, tab_name: "1", status: "working", since: 1, app: "claude-code", program: claude, title: "claude", pane_name: null, seq: 1, pinned: false, focused: false, ...extra });
const chatPane = (extra = {}) => ({ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", title: "agent-chat", name: null, focused: false, zoomed: false, ...extra });
const termPane = (extra = {}) => ({ pane: "p1", terminal: "t1", tab: "tab1", title: "claude", name: null, program: claude, focused: false, ...extra });

let live;
beforeEach(() => {
  memory.clear();
  live = {
    agents: [agent()],
    panes: [termPane(), chatPane()],
    terminals: [host()],
    spaces: [{ id: "s1", name: "acme-shop", machine: null, tabs: [{ id: "tab1", index: 1, name: "1" }, { id: "tab2", index: 2, name: "api" }] }, { id: "s2", name: "billing", machine: null, tabs: [{ id: "tab3", index: 1, name: "1" }] }],
    store: { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } }, "agents.sort": "grouped" },
    commands: [],
    order: null,
  };
  globalThis.host = {
    agents: () => live.agents.map((a) => ({ ...a })),
    terminals: () => live.terminals.map((t) => ({ ...t })),
    panes: () => live.panes.map((p) => ({ ...p })),
    spaces: () => live.spaces,
    focused: () => null,
    hc: async () => ({ code: 0 }),
    run: (name, args) => { live.commands.push([name, args]); return null; },
    shared: (key) => live.store[key],
    setAgentOrder: (order) => { live.order = order; return null; },
    window: () => ({ visible: true, active: true }),
    layoutOptions: () => ({}),
  };
});

const inputs = () => ({ panes: live.panes, terminals: live.terminals, spaces: live.spaces, hosted: live.store[HOSTED_KEY] });
const theme = new Proxy({}, { get: (_t, k) => String(k) });

function paint(rail = false) {
  globalThis.ids = [];
  globalThis.drawn = [];
  globalThis.icons = [];
  globalThis.clicks = new Map();
  const list = new AgentList({ timer: { every() {} } }, false);
  list.rows(theme, rail);
  return { ids: globalThis.ids, drawn: globalThis.drawn, icons: globalThis.icons, clicks: globalThis.clicks };
}

const textsOf = (drawn, id) => drawn.filter(([at]) => at === id).map(([, text]) => text);

test("the chat helpers of the list copy match the header copy's on every host shape", () => {
  const shapes = [
    host(), host({ status: "blocked" }), host({ status: "idle", turn: 2 }), host({ status: "idle", turn: 2, labels: { [SESSION_LABEL]: SESSION, [SEEN_LABEL]: "2" } }),
    host({ status: "idle", turn: 0 }), host({ status: "done" }), host({ status: "error" }), host({ status: null }), host({ state: "finished" }), host({ labels: { [SESSION_LABEL]: OTHER } }),
  ];
  for (const shape of shapes) {
    assert.equal(chatStatus(shape), pair.chatStatus(shape), JSON.stringify(shape));
    assert.equal(chatHost([shape], SESSION), pair.chatHost([shape], SESSION), JSON.stringify(shape));
  }
  assert.equal(SESSION_LABEL, pair.SESSION_LABEL);
  assert.equal(SEEN_LABEL, pair.SEEN_LABEL);
  assert.equal(HOSTED_KEY, pair.HOSTED_KEY);
  for (const record of [{ chat1: { session: SESSION } }, { chat1: { session: "nope" } }, null, [], { chat1: null }]) assert.equal(hostedOf(record, "chat1"), pair.hostedOf(record, "chat1"));
});

test("each open chat pane becomes an agent row with its host's status, its own pane, its space and tab, the host's title and the chat icon", () => {
  assert.deepEqual(chatAgents(inputs()), [{
    address: "t9", pane: "chat1", space: "s1", space_name: "acme-shop", tab: "tab1", tab_index: 1, tab_name: "1",
    status: "working", since: 1000, app: "agent-chat", program: CHAT_PROGRAM, title: "Fix the checkout test", pane_name: null,
    seq: 0, pinned: false, focused: false, at: [0, 0, 1],
  }]);
  assert.equal(CHAT_PROGRAM.icon, "mods/agent-chat-side/message-square.svg");
  assert.ok(readFileSync(new URL("../mods/agent-chat-side/message-square.svg", import.meta.url), "utf8").startsWith("<svg"));
});

test("a chat row reads working, blocked, done after an unseen turn and idle once seen", () => {
  for (const [shape, status] of [[host(), "working"], [host({ status: "blocked" }), "blocked"], [host({ status: "idle", turn: 3 }), "done"], [host({ status: "idle", turn: 3, labels: { [SESSION_LABEL]: SESSION, [SEEN_LABEL]: "3" } }), "idle"]]) {
    live.terminals = [shape];
    assert.equal(chatAgents(inputs())[0].status, status);
  }
});

test("a chat row takes its pin from the host's herdr.pinned label, its focus from its pane, and a name or the chat's title when the host has no title", () => {
  live.terminals = [host({ labels: { [SESSION_LABEL]: SESSION, "herdr.pinned": "1" }, report: {}, status_ms: undefined })];
  live.panes = [termPane(), chatPane({ focused: true, name: "review" })];
  const [row] = chatAgents(inputs());
  assert.equal(row.pinned, true);
  assert.equal(row.focused, true);
  assert.equal(row.title, "review");
  assert.equal(row.pane_name, "review");
  assert.equal(row.since, null);
  live.panes = [termPane(), chatPane({ title: "" })];
  assert.equal(chatAgents(inputs())[0].title, "Agent chat");
});

test("no chat row comes from a terminal pane, a chat the hosted record does not name, a chat with no live host, a host with an unknown status, or a pane in a tab no space lists", () => {
  const none = (why) => assert.deepEqual(chatAgents(inputs()), [], why);
  live.panes = [termPane()];
  none("no chat pane");
  live.panes = [termPane(), chatPane()];
  live.store[HOSTED_KEY] = {};
  none("not hosted");
  live.store[HOSTED_KEY] = { chat1: { session: "nope" } };
  none("a malformed session");
  live.store[HOSTED_KEY] = { chat1: { session: SESSION } };
  live.terminals = [];
  none("no host");
  live.terminals = [host({ state: "finished" })];
  none("a finished host");
  live.terminals = [host({ labels: { [SESSION_LABEL]: OTHER } })];
  none("another session's host");
  live.terminals = [host({ status: "error" })];
  none("an unknown status");
  live.terminals = [host({ address: "" })];
  none("a host with no address");
  live.terminals = [host()];
  live.panes = [chatPane({ tab: "tab-gone" })];
  none("a tab no space lists");
});

test("withChats returns Herdr's agents untouched when no chat is open", () => {
  const agents = [agent(), agent({ address: "t2", pane: "p2", tab: "tab3", space: "s2" })];
  live.panes = [termPane()];
  const merged = withChats(agents, inputs());
  assert.deepEqual(merged, agents);
  assert.equal(merged[0], agents[0]);
});

test("withChats puts each chat in space, tab and pane order and keeps the agents' own order", () => {
  const a1 = agent({ address: "t1", pane: "p1", tab: "tab1" });
  const a2 = agent({ address: "t2", pane: "p2", tab: "tab2" });
  const a3 = agent({ address: "t3", pane: "p3", tab: "tab3", space: "s2" });
  live.panes = [termPane(), termPane({ pane: "p2", tab: "tab2" }), chatPane({ tab: "tab2" }), termPane({ pane: "p3", tab: "tab3" })];
  const order = (agents) => withChats(agents, inputs()).map((a) => a.address);
  assert.deepEqual(order([a1, a2, a3]), ["t1", "t2", "t9", "t3"]);
  live.panes = [termPane(), chatPane({ tab: "tab2" }), termPane({ pane: "p2", tab: "tab2" }), termPane({ pane: "p3", tab: "tab3" })];
  assert.deepEqual(order([a1, a2, a3]), ["t1", "t9", "t2", "t3"], "before a later pane of its tab");
  live.panes = [chatPane({ tab: "tab1" }), termPane(), termPane({ pane: "p3", tab: "tab3" })];
  assert.deepEqual(order([a1, a3]), ["t9", "t1", "t3"], "first");
  live.panes = [termPane(), termPane({ pane: "p3", tab: "tab3" }), chatPane({ tab: "tab3" })];
  assert.deepEqual(order([a1, a3]), ["t1", "t3", "t9"], "last");
  assert.deepEqual(order([]), ["t9"], "alone");
  assert.deepEqual(order([agent({ tab: "tab-gone" })]), ["t1", "t9"], "after agents whose place is unknown");
});

test("the list shows a chat beside the terminal agents, counts it, and orders it for agent navigation", () => {
  assert.deepEqual(allAgents().map((a) => a.address), ["t1", "t9"]);
  const { ids, drawn } = paint();
  assert.ok(ids.includes("agent-t1") && ids.includes("agent-t9"));
  assert.deepEqual(live.order, ["t1", "t9"]);
  globalThis.drawn = [];
  new SheetSide().agentsTitle(theme);
  assert.deepEqual(globalThis.drawn.map(([, text]) => text), ["Agents", "2"]);
  live.terminals = [host({ status: "blocked" })];
  globalThis.drawn = [];
  new SheetSide().agentsTitle(theme);
  assert.deepEqual(globalThis.drawn.map(([, text]) => text), ["Agents", "2", "1 needs you"], "a blocked chat counts as needing you");
});

test("a click on a chat row focuses the chat's pane, not the host terminal, in the full list and on the rail", () => {
  for (const rail of [false, true]) {
    live.commands = [];
    const { clicks } = paint(rail);
    clicks.get("agent-t9")();
    assert.deepEqual(live.commands, [["pane.focus", { pane: "chat1" }]], rail ? "rail" : "list");
  }
});

test("a chat row draws the terminal agents' marks: the spinner while working, Needs you while blocked, the done dot", () => {
  live.agents = [];
  live.store["agents.sort"] = "priority";
  live.terminals = [host()];
  assert.ok(paint().icons.includes("mods/workspace-chrome/spinner.svg"));
  live.terminals = [host({ status: "blocked" })];
  const blocked = paint().drawn.map(([, text]) => text);
  assert.ok(blocked.includes("Needs you"));
  live.terminals = [host({ status: "idle", turn: 2 })];
  const done = paint().drawn.map(([, text]) => text);
  assert.ok(done.includes("Done"), "the Done section");
  assert.ok(!done.includes("Needs you"));
});

test("terminal agent rows draw the same with chat support in place when no chat is open", () => {
  live.agents = [agent(), agent({ address: "t2", pane: "p2", status: "blocked", title: "codex" })];
  live.panes = [termPane(), termPane({ pane: "p2", terminal: "t2" })];
  const first = paint();
  live.store[HOSTED_KEY] = undefined;
  live.terminals = [];
  const second = paint();
  assert.deepEqual(first.ids, second.ids);
  assert.deepEqual(first.drawn, second.drawn);
  assert.deepEqual(live.order, ["t1", "t2"]);
  assert.ok(!first.ids.includes("agent-t9"));
});

test("the copy records the version of Herdr's sheet-side mod it was cloned from, and opens its own menus under its own name", () => {
  const manifest = JSON.parse(readFileSync(new URL("../mods/agent-chat-side/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.cloned_from, { name: "sheet-side", version: "0.1.21" });
  for (const file of ["main.js", "spaces.js"]) {
    const source = readFileSync(new URL(`../mods/agent-chat-side/${file}`, import.meta.url), "utf8");
    assert.ok(!source.includes('mod: "sheet-side"'), file);
  }
});
