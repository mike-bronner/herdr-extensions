import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const element = `
const NODE = Symbol.for("stub.node");
const nodeOf = (value) => value?.[NODE] ?? value;
const make = () => {
  let id = null;
  const node = { id: null, calls: [], children: [] };
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      if (k === NODE) return node;
      return (...args) => {
        if (k === "id") { id = args[0]; node.id = id; globalThis.ids.push(id); globalThis.log.push(["id", id]); globalThis.nodes?.set(id, node); }
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child") node.children.push(nodeOf(args[0]));
        else if (k === "children") node.children.push(...[...args[0]].map(nodeOf));
        else node.calls.push([k, ...args]);
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) { globalThis.drawn.push([id, String(args[0])]); globalThis.log.push(["text", String(args[0])]); }
        if (k === "on_click") globalThis.clicks.set(id, args[0]);
        if (k === "tooltip") globalThis.tips.push([id, args[0]]);
        if (k === "accessibility_label" || k === "role") (globalThis.said ??= []).push([id, k, args[0]]);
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
  herdr: ["agents", "terminals", "panes", "focused", "spaces", "hc", "run", "nextCommand", "shared", "setShared", "setAgentOrder", "window", "layoutOptions", "checking", "keys", "layout", "openOverlay", "props", "theme", "updates", "closeOverlay", "exec", "machines", "watchFolder", "home", "appHome", "readTextFile"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const memory = new Map();
globalThis.localStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)) };

const chats = await import("../mods/agent-inbox/chats.js");
const pairFile = new URL("../../agent-chat/mods/agent-chat-pane/pair.js", import.meta.url);
const pair = existsSync(pairFile) ? await import(pairFile) : null;
const { AgentList, allAgents, statusShape, sourceList } = await import("../mods/agent-inbox/agents.js");
const { default: SheetSide } = await import("../mods/agent-inbox/main.js");
const { CHAT_PROGRAM, HOSTED_KEY, RESUME_KEY, SESSION_LABEL, SEEN_LABEL, chatAgents, chatHost, chatStatus, hostedOf, withChats } = chats;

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
    store: { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } } },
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
    setShared: (key, value) => { live.store[key] = value; return null; },
    setAgentOrder: (order) => { live.order = order; return null; },
    window: () => ({ visible: true, active: true }),
    layoutOptions: () => ({}),
    home: () => "/Users/mike",
    appHome: () => "/Users/mike/.config/herdr-app",
    readTextFile: () => { throw new Error("no settings file"); },
  };
});

const inputs = () => ({ panes: live.panes, terminals: live.terminals, spaces: live.spaces, hosted: live.store[HOSTED_KEY] });
const theme = new Proxy({}, { get: (_t, k) => String(k) });

const newList = (persist = false) => new AgentList({ timer: { every() {} }, spawn() {} }, persist);

function paint(rail = false, list = newList(), t = theme, options) {
  globalThis.nodes = new Map();
  globalThis.ids = [];
  globalThis.drawn = [];
  globalThis.icons = [];
  globalThis.log = [];
  globalThis.clicks = new Map();
  globalThis.tips = [];
  list.rows(t, rail, options);
  return { nodes: globalThis.nodes, ids: globalThis.ids, drawn: globalThis.drawn, icons: globalThis.icons, clicks: globalThis.clicks, log: globalThis.log, tips: globalThis.tips };
}

function rowOf(log, address) {
  const start = log.findIndex(([kind, value]) => kind === "id" && value === `agent-${address}`);
  if (start === -1) return null;
  const end = log.findIndex(([kind, value], i) => i > start && kind === "id" && /^agent-/.test(value) && !value.startsWith("agent-icon-"));
  return log.slice(start, end === -1 ? undefined : end);
}

function heading() {
  globalThis.drawn = [];
  globalThis.log = [];
  new SheetSide().agentsTitle(theme);
  return globalThis.drawn.map(([, text]) => text);
}

const textsOf = (drawn, id) => drawn.filter(([at]) => at === id).map(([, text]) => text);

test("the chat status lookup in agent-inbox matches agent-chat-pane's pair.js on every host shape", { skip: !pair && "agent-chat is not in this clone" }, () => {
  const shapes = [
    host(), host({ status: "blocked" }), host({ status: "idle", turn: 2 }), host({ status: "idle", turn: 2, labels: { [SESSION_LABEL]: SESSION, [SEEN_LABEL]: "2" } }),
    host({ status: "idle", turn: 0 }), host({ status: "idle", turn: 2.5 }), host({ status: "idle", turn: -1 }), host({ status: "idle", turn: "2" }), host({ status: "done" }), host({ status: "error" }), host({ status: null }), host({ state: "finished" }), host({ labels: { [SESSION_LABEL]: OTHER } }),
    { address: "t0", state: "live" }, { address: "t0", state: "live", labels: null }, host({ status: undefined }), host({ turn: undefined }), null,
  ];
  for (const shape of shapes) {
    assert.equal(chatStatus(shape), pair.chatStatus(shape), JSON.stringify(shape));
    assert.equal(chatHost([shape], SESSION), pair.chatHost([shape], SESSION), JSON.stringify(shape));
  }
  for (const list of [[{ address: "t0", state: "live" }, host()], [null, 7, { state: "live" }, host()], [], null, undefined]) {
    assert.equal(chatHost(list, SESSION), pair.chatHost(list, SESSION), JSON.stringify(list));
    assert.equal(chatHost(list, SESSION)?.address ?? null, list?.length ? "t9" : null, JSON.stringify(list));
  }
  assert.equal(SESSION_LABEL, pair.SESSION_LABEL);
  assert.equal(SEEN_LABEL, pair.SEEN_LABEL);
  assert.equal(HOSTED_KEY, pair.HOSTED_KEY);
  for (const record of [{ chat1: { session: SESSION } }, { chat1: { session: "nope" } }, null, [], { chat1: null }]) assert.equal(hostedOf(record, "chat1"), pair.hostedOf(record, "chat1"));
});

test("the chat status lookup reads each host shape on its own: working and blocked as they are, an idle host done only after a positive whole turn it has not seen, and nothing for any other status", () => {
  const cases = [
    [host(), "working"], [host({ status: "blocked" }), "blocked"],
    [host({ status: "idle", turn: 2 }), "done"], [host({ status: "idle", turn: 2, labels: { [SESSION_LABEL]: SESSION, [SEEN_LABEL]: "2" } }), "idle"],
    [host({ status: "idle", turn: 2, labels: null }), "done"], [host({ status: "idle", turn: 3, labels: { [SEEN_LABEL]: "2" } }), "done"],
    [host({ status: "idle", turn: 0 }), "idle"], [host({ status: "idle", turn: -1 }), "idle"], [host({ status: "idle", turn: 2.5 }), "idle"], [host({ status: "idle", turn: "2" }), "idle"], [host({ status: "idle", turn: undefined }), "idle"],
    [host({ status: "done" }), null], [host({ status: "error" }), null], [host({ status: null }), null], [host({ status: undefined }), null], [{ address: "t0", state: "live" }, null], [null, null], [undefined, null],
  ];
  for (const [shape, status] of cases) assert.equal(chatStatus(shape), status, JSON.stringify(shape));
});

test("the chat host lookup finds only a live terminal labelled with the session, and the hosted lookup returns a pane's session only when it is a UUID", () => {
  assert.equal(chatHost([{ address: "t0", state: "live" }, host()], SESSION)?.address, "t9");
  assert.equal(chatHost([null, 7, { state: "live" }, host()], SESSION)?.address, "t9");
  for (const [list, session] of [[[host({ state: "finished" })], SESSION], [[host({ labels: { [SESSION_LABEL]: OTHER } })], SESSION], [[host({ labels: null })], SESSION], [[host()], "nope"], [[host()], null], [[], SESSION], [null, SESSION], [undefined, SESSION], [{ t9: host() }, SESSION]]) {
    assert.equal(chatHost(list, session), null, JSON.stringify([list, session]));
  }
  assert.equal(hostedOf({ chat1: { session: SESSION, machine: null } }, "chat1"), SESSION);
  for (const record of [null, undefined, [], {}, "chat1", { chat1: null }, { chat1: {} }, { chat1: { session: "nope" } }, { chat1: { session: 7 } }, { chat2: { session: SESSION } }, [{ session: SESSION }]]) {
    assert.equal(hostedOf(record, "chat1"), null, JSON.stringify(record));
  }
});

test("each open chat pane becomes an agent row with its host's status, its own pane, its space and tab, the host's title and the chat icon", () => {
  assert.deepEqual(chatAgents(inputs()), [{
    address: "t9", pane: "chat1", space: "s1", space_name: "acme-shop", tab: "tab1", tab_index: 1, tab_name: "1",
    status: "working", since: 1000, app: "agent-chat", program: CHAT_PROGRAM, title: "Fix the checkout test", pane_name: null,
    seq: 0, pinned: false, focused: false, at: [0, 0, 1],
  }]);
  assert.equal(CHAT_PROGRAM.icon, "mods/agent-inbox/message-square.svg");
  assert.ok(readFileSync(new URL("../mods/agent-inbox/message-square.svg", import.meta.url), "utf8").startsWith("<svg"));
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

test("the list shows a chat beside the terminal agents, counts it, and passes it to setAgentOrder after the terminal agent", () => {
  assert.deepEqual(allAgents().map((a) => a.address), ["t1", "t9"]);
  const { ids } = paint();
  assert.ok(ids.includes("agent-t1") && ids.includes("agent-t9"));
  assert.deepEqual(live.order, ["t1", "t9"]);
  assert.deepEqual(heading(), ["Agents", "2"]);
  live.terminals = [host({ status: "blocked" })];
  assert.deepEqual(heading(), ["Agents", "2"], "a blocked chat counts once, and the Needs you section names it");
});

test("a click on a row focuses that agent's pane, the chat's pane for a chat row and not its host terminal, in the full list and on the rail", () => {
  for (const rail of [false, true]) {
    live.commands = [];
    const { clicks } = paint(rail);
    clicks.get("agent-t9")();
    clicks.get("agent-t1")();
    assert.deepEqual(live.commands, [["pane.focus", { pane: "chat1" }], ["pane.focus", { pane: "p1" }]], rail ? "rail" : "list");
  }
});

test("a chat row draws the terminal agents' marks: the spinner while working, Needs you while blocked, the done dot", () => {
  live.agents = [];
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
  assert.deepEqual(live.order, ["t2", "t1"], "the blocked agent first, under Needs you");
  assert.ok(!first.ids.includes("agent-t9"));
});

test("the copy records the version of Herdr's sheet-side mod it was cloned from, opens its own menus under the agent-inbox name, and names no old folder", () => {
  const manifest = JSON.parse(readFileSync(new URL("../mods/agent-inbox/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.cloned_from, { name: "sheet-side", version: "0.1.21" });
  for (const file of ["main.js", "spaces.js"]) {
    const source = readFileSync(new URL(`../mods/agent-inbox/${file}`, import.meta.url), "utf8");
    assert.ok(!source.includes('mod: "sheet-side"'), file);
    assert.ok(source.includes('mod: "agent-inbox"'), file);
  }
  for (const file of readdirSync(new URL("../mods/agent-inbox/", import.meta.url))) {
    assert.ok(!readFileSync(new URL(`../mods/agent-inbox/${file}`, import.meta.url), "utf8").includes("agent-chat-side"), file);
  }
});

test("while a chat is open, withChats keeps Herdr's agent objects as they are, a chat in another tab leaves the terminal row unchanged, and a chat in the same tab counts as a second agent of that tab", () => {
  live.agents = [agent({ title: "fix login" })];
  const panes = (chat) => [termPane({ title: "zsh" }), termPane({ pane: "p5", terminal: "t5", tab: "tab2", title: "zsh" }), ...(chat ? [chat] : [])];
  live.panes = panes(null);
  const alone = rowOf(paint().log, "t1");
  assert.ok(alone && alone.length > 1);

  live.panes = panes(chatPane({ tab: "tab2" }));
  const herdr = live.agents.map((a) => ({ ...a }));
  const merged = withChats(herdr, inputs());
  assert.deepEqual(merged.map((a) => a.address), ["t1", "t9"]);
  assert.equal(merged[0], herdr[0], "the same object");
  assert.deepEqual(herdr, live.agents, "not changed");
  const otherTab = paint();
  assert.deepEqual(rowOf(otherTab.log, "t1"), alone, "a chat in another tab");
  assert.ok(rowOf(otherTab.log, "t9"));

  live.panes = panes(chatPane({ tab: "tab1" }));
  const sameTab = paint();
  const shared = rowOf(sameTab.log, "t1");
  assert.ok(rowOf(sameTab.log, "t9"));
  assert.ok(alone.some(([kind, text]) => kind === "text" && text === "fix login"), "alone, the row leads with its own title too");
  assert.ok(shared.some(([kind, text]) => kind === "text" && text === "fix login"), "beside a chat in its tab, the row reads its own title, as beside a second terminal agent");
  live.panes = panes(null);
  live.agents = [agent({ title: "fix login" }), agent({ address: "t6", pane: "p6", title: "review" })];
  assert.deepEqual(rowOf(paint().log, "t1"), shared, "the same label a second terminal agent in the tab gives");
});

test("two chats after the same terminal agent come out in pane order after it, and the heading counts each of them", () => {
  const second = "7c2d9e14-5a3b-4f6c-8d1e-9b0a2c3d4e5f";
  live.store[HOSTED_KEY] = { chat1: { session: SESSION, machine: null }, chat2: { session: second, machine: null } };
  live.terminals = [host(), host({ address: "t10", labels: { [SESSION_LABEL]: second }, status: "blocked" })];
  live.panes = [termPane(), chatPane({ pane: "chat2" }), chatPane()];
  assert.deepEqual(allAgents().map((a) => a.address), ["t1", "t10", "t9"]);
  live.panes = [termPane(), chatPane(), chatPane({ pane: "chat2" })];
  assert.deepEqual(allAgents().map((a) => a.address), ["t1", "t9", "t10"]);
  paint();
  assert.deepEqual(live.order, ["t10", "t1", "t9"], "the blocked chat under Needs you, then the working agents in pane order");
  assert.deepEqual(heading(), ["Agents", "3"]);
});

test("chats in different spaces each go in with their own space, in pane order beside its agents", () => {
  const second = "7c2d9e14-5a3b-4f6c-8d1e-9b0a2c3d4e5f";
  live.store[HOSTED_KEY] = { chat1: { session: SESSION, machine: null }, chat2: { session: second, machine: null } };
  live.terminals = [host(), host({ address: "t10", labels: { [SESSION_LABEL]: second } })];
  live.agents = [agent(), agent({ address: "t3", pane: "p3", tab: "tab3", space: "s2", space_name: "billing" })];
  live.panes = [termPane(), chatPane({ pane: "chat2", tab: "tab3" }), termPane({ pane: "p3", terminal: "t3", tab: "tab3" }), chatPane()];
  const merged = allAgents();
  assert.deepEqual(merged.map((a) => a.address), ["t1", "t9", "t10", "t3"]);
  assert.deepEqual(merged.map((a) => a.space), ["s1", "s1", "s2", "s2"]);
  paint();
  assert.deepEqual(live.order, ["t1", "t9", "t10", "t3"]);
  assert.deepEqual(heading(), ["Agents", "4"]);
});

const rowIds = (ids) => ids.filter((id) => /^agent-(?!icon-|section-)/.test(id));
const sectionIds = (ids) => ids.filter((id) => id.startsWith("agent-section-"));

test("the list has one row per agent, terminal agents and chats, and no row for a shell pane or a chat with no agent", () => {
  live.panes = [termPane(), termPane({ pane: "p7", terminal: "t7", title: "zsh", program: { key: "zsh", name: "zsh", agent: false } }), chatPane(), chatPane({ pane: "chat2", tab: "tab2" })];
  live.terminals = [host(), { address: "t7", state: "live", labels: {}, status: null }];
  assert.deepEqual(rowIds(paint().ids), ["agent-t1", "agent-t9"]);
  assert.deepEqual(live.order, ["t1", "t9"]);
});

test("rows group into Needs you, Done, Working and Idle in that order, an empty section is not drawn, and Herdr's grouped-by-space sort does not apply", () => {
  live.store["agents.sort"] = "grouped";
  live.agents = [
    agent({ address: "t1", status: "idle" }),
    agent({ address: "t2", pane: "p2", tab: "tab2", tab_name: "api", status: "working" }),
    agent({ address: "t3", pane: "p3", tab: "tab3", space: "s2", space_name: "billing", status: "blocked" }),
  ];
  live.terminals = [host({ status: "idle", turn: 2 })];
  const all = paint();
  assert.deepEqual(sectionIds(all.ids), ["agent-section-status-blocked", "agent-section-status-done", "agent-section-status-working", "agent-section-status-idle"]);
  assert.deepEqual(["Needs you", "Done", "Working", "Idle"].map((label) => all.drawn.some(([, text]) => text === label)), [true, true, true, true]);
  assert.deepEqual(live.order, ["t3", "t9", "t2", "t1"]);
  for (const space of ["acme-shop", "billing"]) assert.ok(!all.drawn.some(([, text]) => text === space), `no ${space} group heading`);

  live.agents = live.agents.filter((a) => a.status !== "working");
  const some = paint();
  assert.deepEqual(sectionIds(some.ids), ["agent-section-status-blocked", "agent-section-status-done", "agent-section-status-idle"]);
  assert.ok(!some.drawn.some(([, text]) => text === "Working"));
});

test("each row leads with its agent's own title, alone in its tab or not, and keeps its space and tab as space · tab for its tooltip, or as its title when it has no title of its own", () => {
  live.agents = [agent({ title: "fix login" }), agent({ address: "t2", pane: "p2", tab: "tab2", tab_name: "api" })];
  live.panes = [termPane({ title: "zsh" }), termPane({ pane: "p2", terminal: "t2", tab: "tab2" }), chatPane(), chatPane({ pane: "chat2", tab: "tab3" })];
  const second = "7c2d9e14-5a3b-4f6c-8d1e-9b0a2c3d4e5f";
  live.store[HOSTED_KEY] = { chat1: { session: SESSION }, chat2: { session: second } };
  live.terminals = [host(), host({ address: "t10", labels: { [SESSION_LABEL]: second }, report: { title: "Plan the invoices" } })];
  const { log, tips } = paint();
  const texts = (address) => rowOf(log, address).filter(([kind]) => kind === "text").map(([, text]) => text);
  const tip = (address) => tips.find(([id]) => id === `agent-${address}`)[1];
  for (const [address, title, place] of [["t1", "fix login", "acme-shop · 1"], ["t9", "Fix the checkout test", "acme-shop · 1"], ["t10", "Plan the invoices", "billing · 1"]]) {
    assert.equal(texts(address)[0], title, address);
    assert.ok(!texts(address).includes(place), address);
    assert.ok(tip(address).includes(place), address);
  }
  assert.equal(texts("t2")[0], "acme-shop · api", "a named tab alone says only where it lives");
  assert.ok(!texts("t2").includes("api"));
});

function clocked(t, start) {
  const clock = { now: start };
  t.mock.method(Date, "now", () => clock.now);
  return clock;
}

test("a row keeps its place in its section while other agents change status, a row that comes back goes to the end, and Needs you lists the longest-waiting agent first", (t) => {
  const clock = clocked(t, 1000);
  live.agents = ["t1", "t2", "t3"].map((address, i) => agent({ address, pane: `p${i + 1}` }));
  live.panes = [termPane(), termPane({ pane: "p2", terminal: "t2" }), termPane({ pane: "p3", terminal: "t3" }), chatPane()];
  const list = newList();
  const step = (statuses) => {
    clock.now += 1000;
    live.agents = live.agents.map((a) => ({ ...a, status: statuses[a.address] ?? a.status }));
    paint(false, list);
    return live.order;
  };
  assert.deepEqual(step({}), ["t1", "t2", "t3", "t9"], "first sight keeps space, tab and pane order");
  assert.deepEqual(step({ t1: "blocked" }), ["t1", "t2", "t3", "t9"]);
  assert.deepEqual(step({ t2: "idle" }), ["t1", "t3", "t9", "t2"], "t3 and the chat keep their order in Working");
  assert.deepEqual(step({ t2: "working" }), ["t1", "t3", "t9", "t2"], "back in Working, t2 goes after the rows already there");
  assert.deepEqual(step({ t3: "blocked" }), ["t1", "t3", "t9", "t2"]);
  assert.deepEqual(step({ t2: "blocked" }), ["t1", "t3", "t2", "t9"], "Needs you: longest waiting first");
  assert.deepEqual(step({ t1: "working" }), ["t3", "t2", "t9", "t1"]);
  assert.deepEqual(step({ t1: "blocked" }), ["t3", "t2", "t1", "t9"], "a newly blocked agent waits behind the others");
});

test("the order in each section survives a restart, and a stored entry with no time or bad JSON counts as just arrived", (t) => {
  const clock = clocked(t, 1000);
  live.agents = [agent(), agent({ address: "t2", pane: "p2" })];
  live.panes = [termPane(), termPane({ pane: "p2", terminal: "t2" }), chatPane()];
  const list = newList(true);
  paint(false, list);
  clock.now = 2000;
  live.agents = [agent({ status: "idle" }), agent({ address: "t2", pane: "p2" })];
  paint(false, list);
  clock.now = 3000;
  live.agents = [agent(), agent({ address: "t2", pane: "p2" })];
  paint(false, list);
  assert.deepEqual(live.order, ["t2", "t9", "t1"]);
  assert.equal(JSON.parse(memory.get("agents.entered")).t1.at, 3000);

  clock.now = 4000;
  paint(false, newList(true));
  assert.deepEqual(live.order, ["t2", "t9", "t1"], "a new list reads the stored order");

  memory.set("agents.entered", JSON.stringify({ t1: { s: "working", at: "soon" }, t2: { s: "working", at: 1 }, t9: { s: "working" } }));
  paint(false, newList(true));
  assert.deepEqual(live.order, ["t2", "t1", "t9"], "t1 and the chat have no usable time, so they arrive now, in place order");
  assert.equal(JSON.parse(memory.get("agents.entered")).t1.at, 4000);

  memory.set("agents.entered", "{not json");
  paint(false, newList(true));
  assert.deepEqual(live.order, ["t1", "t2", "t9"], "bad JSON starts fresh in place order");
});

test("an entry for an agent that left stays 30 days, so its row comes back in place, and is dropped after that", (t) => {
  const clock = clocked(t, 1000);
  const list = newList();
  paint(false, list);
  assert.ok(list.entered.t1 && list.entered.t9);
  live.agents = [];
  clock.now += 30 * 86400000;
  live.terminals = [host({ status: "blocked" })];
  paint(false, list);
  assert.ok(list.entered.t1, "30 days to the ms: kept");
  clock.now += 1;
  live.terminals = [host()];
  paint(false, list);
  assert.equal(list.entered.t1, undefined, "past 30 days: dropped");
});

const { endedChats, seenChats } = chats;
const cx = { stop_propagation() {}, notify() {} };
const ENDED = "ended:chat1";

function endChat(list) {
  paint(false, list);
  live.terminals = [];
  return paint(false, list);
}

test("a chat whose host ended after the list saw it live gets a row under Ended, below Idle, with its last title, and the chat icon on the rail", () => {
  live.agents = [agent({ status: "idle" })];
  const list = newList();
  const { ids, drawn, log, icons } = endChat(list);
  assert.deepEqual(sectionIds(ids), ["agent-section-status-idle", "agent-section-status-ended"]);
  assert.ok(drawn.some(([, text]) => text === "Ended"));
  assert.deepEqual(live.order, ["t1", ENDED]);
  list.idleOpen = true;
  const open = paint(false, list);
  assert.equal(rowOf(open.log, ENDED).find(([kind]) => kind === "text")[1], "Fix the checkout test");
  assert.ok(!icons.includes(CHAT_PROGRAM.icon));
  assert.ok(paint(true, list).icons.includes(CHAT_PROGRAM.icon));
  assert.ok(rowOf(log, ENDED));
});

test("an Ended row stays while its chat pane is open and goes once its tab closes", () => {
  const list = newList();
  endChat(list);
  for (let i = 0; i < 3; i += 1) {
    paint(false, list);
    assert.deepEqual(live.order, ["t1", ENDED], `paint ${i + 1}`);
  }
  live.panes = [termPane()];
  paint(false, list);
  assert.deepEqual(live.order, ["t1"]);
});

test("a resumed chat leaves Ended and takes its live status again", () => {
  const list = newList();
  endChat(list);
  live.terminals = [host({ address: "t12", status: "blocked" })];
  paint(false, list);
  assert.deepEqual(live.order, ["t12", "t1"]);
});

test("no Ended row for a chat never seen live, a chat on another machine, a chat hosting another session than the one seen, a live host with an unknown status, or a pane in a tab no space lists", () => {
  const ended = (seen) => endedChats(inputs(), seen).map((row) => row.address);
  const seen = { chat1: { session: SESSION, title: "Fix the checkout test" } };
  live.terminals = [];
  assert.deepEqual(ended(seen), [ENDED], "the base case ends");
  assert.deepEqual(ended({}), [], "never seen live: still starting");
  live.store[HOSTED_KEY] = { chat1: { session: SESSION, machine: "box" } };
  assert.deepEqual(ended(seen), [], "another machine");
  live.store[HOSTED_KEY] = { chat1: { session: SESSION } };
  assert.deepEqual(ended(seen), [], "no machine named");
  live.store[HOSTED_KEY] = { chat1: { session: OTHER, machine: null } };
  assert.deepEqual(ended(seen), [], "another session");
  live.store[HOSTED_KEY] = { chat1: { session: SESSION, machine: null } };
  live.terminals = [host({ status: "error" })];
  assert.deepEqual(ended(seen), [], "a live host with an unknown status");
  live.terminals = [];
  live.panes = [chatPane({ tab: "tab-gone" })];
  assert.deepEqual(ended(seen), [], "a tab no space lists");
});

function hoverEnded() {
  const list = newList();
  endChat(list);
  list.hovered = ENDED;
  const drawn = paint(false, list);
  live.commands = [];
  return { list, ...drawn };
}

test("an Ended row has no pin, and on hover offers resume, which resumes and focuses its chat, and close, which closes its tab", () => {
  const { list, ids, clicks } = hoverEnded();
  assert.ok(!ids.includes(`pin-${ENDED}`));
  clicks.get(`resume-${ENDED}`)({}, cx);
  clicks.get(`close-${ENDED}`)({}, cx);
  assert.deepEqual(live.commands, [["agent-chat.resume", undefined], ["pane.focus", { pane: "chat1" }], ["tab.close", { id: "tab1" }]]);
  list.hovered = "t1";
  const other = paint(false, list);
  assert.ok(other.ids.includes("pin-t1"), "a live row keeps its pin");
  assert.ok(!other.ids.includes("resume-t1") && !other.ids.includes("close-t1"));
});

test("Resume names the chat's pane and its hosted session in agent-chat.resume before it runs the request, and keeps other pending entries", () => {
  const { clicks } = hoverEnded();
  const pending = { chat7: { session: OTHER, at: 5 } };
  live.store[RESUME_KEY] = pending;
  let asked = null;
  globalThis.host.run = (name, args) => { if (name === "agent-chat.resume") asked = structuredClone(live.store[RESUME_KEY]); live.commands.push([name, args]); return null; };
  const start = Date.now();
  clicks.get(`resume-${ENDED}`)({}, cx);
  const end = Date.now();
  assert.deepEqual(live.commands, [["agent-chat.resume", undefined], ["pane.focus", { pane: "chat1" }]]);
  assert.deepEqual(Object.keys(asked).sort(), ["chat1", "chat7"], "the entry is in the key when the command runs");
  assert.deepEqual(asked.chat7, { session: OTHER, at: 5 }, "another pending entry stays");
  assert.equal(asked.chat1.session, SESSION);
  assert.ok(Number.isInteger(asked.chat1.at) && asked.chat1.at >= start && asked.chat1.at <= end, "at is the click time in milliseconds");
  assert.deepEqual(pending, { chat7: { session: OTHER, at: 5 } }, "the stored value is replaced, not changed in place");
});

test("Resume starts agent-chat.resume when no request is pending, and takes the session the hosted key records at the click", () => {
  const { clicks } = hoverEnded();
  live.store[HOSTED_KEY] = { chat1: { session: OTHER, machine: null } };
  clicks.get(`resume-${ENDED}`)({}, cx);
  assert.deepEqual(Object.keys(live.store[RESUME_KEY]), ["chat1"]);
  assert.equal(live.store[RESUME_KEY].chat1.session, OTHER);
});

test("Resume on a row whose pane has no recorded session makes no resume request and only focuses the chat", () => {
  for (const hosted of [undefined, {}, { chat1: null }, { chat1: { session: "nope", machine: null } }, { chat7: { session: SESSION, machine: null } }]) {
    live.store = { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } } };
    live.terminals = [host()];
    const { clicks } = hoverEnded();
    live.store[HOSTED_KEY] = hosted;
    clicks.get(`resume-${ENDED}`)({}, cx);
    assert.deepEqual(live.commands, [["pane.focus", { pane: "chat1" }]], JSON.stringify(hosted));
    assert.ok(!(RESUME_KEY in live.store), JSON.stringify(hosted));
  }
});

test("the Ended row survives a restart through the stored chats.seen record, and the heading counts it", () => {
  endChat(newList(true));
  assert.deepEqual(JSON.parse(memory.get("chats.seen")), { chat1: { session: SESSION, title: "Fix the checkout test" } });
  paint(false, newList(true));
  assert.deepEqual(live.order, ["t1", ENDED]);
  assert.deepEqual(heading(), ["Agents", "2"]);
  memory.set("chats.seen", "{not json");
  paint(false, newList(true));
  assert.deepEqual(live.order, ["t1"], "bad JSON: nothing seen, so no Ended row");
});

test("chats.seen keeps the last title a host reported, keeps a closed pane's entry 30 days, and forgets it after that", () => {
  const chatOnly = { panes: [chatPane()], terminals: [host()], hosted: { chat1: { session: SESSION, machine: null } } };
  let seen = seenChats({}, chatOnly, 0);
  assert.deepEqual(seen, { chat1: { session: SESSION, title: "Fix the checkout test" } });
  seen = seenChats(seen, { ...chatOnly, terminals: [host({ report: {} })] }, 0);
  assert.equal(seen.chat1.title, "Fix the checkout test", "a host with no title keeps the last one");
  seen = seenChats(seen, { ...chatOnly, terminals: [host({ labels: { [SESSION_LABEL]: OTHER }, report: {} })], hosted: { chat1: { session: OTHER, machine: null } } }, 0);
  assert.deepEqual(seen.chat1, { session: OTHER, title: null }, "a new session does not inherit the old title");
  seen = seenChats({ chat1: { session: SESSION, title: "x" } }, { ...chatOnly, panes: [] }, 1000);
  assert.deepEqual(seen.chat1, { session: SESSION, title: "x", gone: 1000 });
  assert.deepEqual(seenChats(seen, { ...chatOnly, panes: [] }, 1000 + 30 * 86400000).chat1.gone, 1000, "30 days to the ms: kept");
  assert.deepEqual(seenChats(seen, { ...chatOnly, panes: [] }, 1001 + 30 * 86400000), {}, "past 30 days: dropped");
  assert.deepEqual(seenChats(seen, { ...chatOnly, terminals: [] }, 5000), { chat1: { session: SESSION, title: "x" } }, "the pane is back: gone is cleared");
  assert.deepEqual(seenChats({ chat1: { session: "nope" }, chat2: null }, { ...chatOnly, panes: [], terminals: [] }, 0), {}, "malformed entries are dropped");
});

test("a row falls back to unit 1's label when its agent's title is not its own: a program name or key, a path, a user@host or its address", () => {
  live.panes = [termPane(), termPane({ pane: "p2", terminal: "t2", tab: "tab2" })];
  live.store[HOSTED_KEY] = {};
  for (const title of ["claude", "Claude Code", "~/code/shop", "mike@box", "t2", ""]) {
    live.agents = [agent({ address: "t2", pane: "p2", tab: "tab2", tab_name: "api", title })];
    const texts = rowOf(paint().log, "t2").filter(([kind]) => kind === "text").map(([, text]) => text);
    assert.equal(texts[0], "acme-shop · api", JSON.stringify(title));
    assert.ok(!texts.includes(title) || title === "", JSON.stringify(title));
  }
  live.store[HOSTED_KEY] = { chat1: { session: SESSION, machine: null } };
  live.terminals = [host({ report: {} })];
  live.panes = [chatPane({ tab: "tab2" })];
  live.agents = [];
  assert.equal(rowOf(paint().log, "t9").filter(([kind]) => kind === "text")[0][1], "acme-shop · api", "a chat with no title of its own");
});

test("Idle starts folded, and its open or folded state persists across a restart", () => {
  live.agents = [agent({ status: "idle" })];
  live.terminals = [];
  const first = paint(false, newList(true));
  assert.deepEqual(rowIds(first.ids), [], "folded by default");
  first.clicks.get("agent-section-status-idle")({}, cx);
  assert.equal(memory.get("idle.open"), "true");
  const second = paint(false, newList(true));
  assert.deepEqual(rowIds(second.ids), ["agent-t1"], "a new list opens it again");
  second.clicks.get("agent-section-status-idle")({}, cx);
  assert.equal(memory.get("idle.open"), "false");
  assert.deepEqual(rowIds(paint(false, newList(true)).ids), [], "folded again after a restart");
});

const rowTexts = (log, address) => rowOf(log, address).filter(([kind]) => kind === "text").map(([, text]) => text);

test("a nested helper's section is stamped while it is nested, so once un-nested while blocked it waits behind an agent that entered Needs you later", (t) => {
  const clock = clocked(t, 1000);
  live.panes = [termPane(), termPane({ pane: "p2", terminal: "t2" }), termPane({ pane: "p3", terminal: "t3" })];
  live.store[HOSTED_KEY] = {};
  live.terminals = [];
  const x = (status) => agent({ address: "t2", pane: "p2", status });
  const list = newList();
  const step = (agents, terminals = []) => {
    clock.now += 1000;
    live.agents = agents;
    live.terminals = terminals;
    paint(false, list);
  };
  step([agent(), x("blocked")]);
  assert.equal(list.entered.t2.s, "blocked");
  const nested = [{ address: "t2", parent: "t1", state: "live", status: "working" }];
  step([agent(), x("working")], nested);
  assert.deepEqual(list.entered.t2, { s: "working", at: 3000 }, "stamped while nested and not drawn");
  step([agent(), x("working"), agent({ address: "t3", pane: "p3", status: "blocked" })], nested);
  step([agent(), x("blocked"), agent({ address: "t3", pane: "p3", status: "blocked" })], nested);
  step([agent(), x("blocked"), agent({ address: "t3", pane: "p3", status: "blocked" })]);
  assert.ok(live.order.indexOf("t3") < live.order.indexOf("t2"), JSON.stringify(live.order));
});

test("the place reads only the space name when the tab has no name or spaces() does not list the tab, with the agent's own title still first", () => {
  live.store[HOSTED_KEY] = {};
  live.spaces = [{ id: "s1", name: "acme-shop", machine: null, tabs: [{ id: "tab1", index: 1, name: "" }] }];
  live.panes = [termPane(), termPane({ pane: "p2", terminal: "t2", tab: "tab-gone" })];
  live.agents = [agent({ tab_name: "", title: "fix login" }), agent({ address: "t2", pane: "p2", tab: "tab-gone", tab_name: "", title: "claude" })];
  const { log, tips } = paint();
  assert.equal(rowTexts(log, "t1")[0], "fix login");
  for (const address of ["t1", "t2"]) {
    assert.ok(tips.find(([id]) => id === `agent-${address}`)[1].startsWith("acme-shop · "), address);
    assert.ok(!rowTexts(log, address).some((text) => text.includes(" · ")), address);
  }
});

test("the rail tooltip is the place, and a row's tooltip is the place followed by the agent's own title", () => {
  live.store[HOSTED_KEY] = {};
  live.agents = [agent({ title: "fix login" })];
  const tip = (tips, address) => tips.filter(([id]) => id === `agent-${address}`).map(([, text]) => text);
  assert.deepEqual(tip(paint(true).tips, "t1"), ["acme-shop · 1"]);
  assert.deepEqual(tip(paint().tips, "t1"), ["acme-shop · 1 · fix login"]);
});

test("a pinned agent gets the Pinned section first, before the Needs you rows, and shows its place", () => {
  live.store[HOSTED_KEY] = {};
  live.agents = [
    agent({ address: "t1", status: "blocked" }),
    agent({ address: "t2", pane: "p2", tab: "tab2", tab_name: "api", status: "working" }),
    agent({ address: "t3", pane: "p3", tab: "tab3", space: "s2", space_name: "billing", status: "working", pinned: true }),
  ];
  const { ids, log } = paint();
  assert.deepEqual(sectionIds(ids), ["agent-section-pinned", "agent-section-status-blocked", "agent-section-status-working"]);
  assert.deepEqual(live.order, ["t3", "t1", "t2"]);
  assert.ok(rowTexts(log, "t3").includes("billing · 1"));
});

test("an idle row is drawn only when idle.open is stored as \"true\"", () => {
  live.store[HOSTED_KEY] = {};
  live.agents = [agent({ status: "idle" })];
  for (const [value, drawn] of [[null, false], ["false", false], ["yes", false], ["true", true]]) {
    if (value === null) memory.delete("idle.open");
    else memory.set("idle.open", value);
    assert.equal(rowIds(paint(false, newList(true)).ids).includes("agent-t1"), drawn, String(value));
  }
});

const CHAT_MAIN = "/Users/mike/.config/herdr-app/mods/agent-chat/main.js";

async function chatSide(read) {
  globalThis.host.props = () => ({ part: "agents" });
  globalThis.host.checking = () => true;
  const reads = [];
  globalThis.host.readTextFile = (path) => { reads.push(path); return read(path); };
  const jobs = [];
  const context = { notified: 0, notify() { context.notified += 1; }, spawn: (job) => jobs.push(job), timer: { every() {}, after() {} },
    focus_handle: () => ({ is_focused: () => true, focus() {} }) };
  const side = new SheetSide();
  side.init({}, context);
  await Promise.all(jobs.map((job) => job(context)));
  return { side, context, reads };
}

const installed = (path) => Promise.resolve(path === CHAT_MAIN ? "export default class {}" : null);

function sidebar(narrow, side) {
  globalThis.ids = [];
  globalThis.drawn = [];
  globalThis.icons = [];
  globalThis.log = [];
  globalThis.clicks = new Map();
  globalThis.tips = [];
  globalThis.said = [];
  live.overlays = [];
  globalThis.host.openOverlay = (spec) => { live.overlays.push(spec); return null; };
  side.agentList(theme, narrow);
  return { ids: globalThis.ids, icons: globalThis.icons, clicks: globalThis.clicks, tips: globalThis.tips, said: globalThis.said };
}

const NEW_CHAT = "agent-inbox-new-chat";
const saidBy = (said, id) => said.filter(([at]) => at === id).map(([, kind, value]) => [kind, value]);

const ACTIVE_SPACES = () => [{ ...live.spaces[0] }, { ...live.spaces[1], active: true }];

test("a click on the plus button asks agent-chat for a New chat pane with its draft open request, in the full list and on the rail, with or without an active space", async () => {
  const { side } = await chatSide(installed);
  for (const spaces of [ACTIVE_SPACES(), live.spaces.map((s) => ({ ...s, active: false })), []]) {
    live.spaces = spaces;
    for (const narrow of [false, true]) {
      live.commands = [];
      live.overlays = [];
      const { ids, icons, clicks, said } = sidebar(narrow, side);
      const at = `${spaces.length} spaces, active ${spaces.some((s) => s.active)}, narrow ${narrow}`;
      assert.ok(ids.includes(NEW_CHAT), `${at}: the button is drawn`);
      assert.ok(icons.includes("mods/workspace-chrome/plus.svg"), `${at}: the plus icon`);
      assert.deepEqual(saidBy(said, NEW_CHAT).map(([kind]) => kind), ["role", "accessibility_label"], at);
      assert.equal(saidBy(said, NEW_CHAT)[0][1], "button", at);
      clicks.get(NEW_CHAT)();
      assert.deepEqual(live.overlays, [{ mod: "agent-chat", kind: "window", frame: "none", width: 1, height: 1, props: { open: { draft: true } } }], at);
      assert.deepEqual(live.commands, [], `${at}: agent-chat picks the space, so no Herdr command runs here`);
    }
  }
});

test("with agent-chat's mod installed, the agents heading draws the new chat button and the keyboard reaches it before the first section, in the full list and on the rail", async () => {
  const { side, context, reads } = await chatSide(installed);
  assert.deepEqual(reads, [CHAT_MAIN]);
  assert.equal(context.notified, 1, "finding the mod redraws the list");
  for (const narrow of [false, true]) {
    const { ids } = sidebar(narrow, side);
    assert.ok(ids.includes(NEW_CHAT), `narrow ${narrow}: the button is drawn`);
    assert.equal(side.agents.controls()[0].id, NEW_CHAT, `narrow ${narrow}: the button is the first keyboard stop`);
  }
});

test("without agent-chat's mod, or when its folder cannot be read, the agents heading draws no new chat button and the keyboard has no stop for it, in the full list and on the rail", async () => {
  const reads = {
    "an absent file": () => Promise.resolve(null),
    "a rejected read": () => Promise.reject(new Error("unreadable")),
    "a read that throws": () => { throw new Error("unreadable"); },
    "a read that returns no text": () => Promise.resolve(undefined),
  };
  for (const [name, read] of Object.entries(reads)) {
    const { side, context } = await chatSide(read);
    assert.equal(context.notified, 0, `${name}: nothing to redraw`);
    for (const narrow of [false, true]) {
      live.overlays = [];
      const { ids } = sidebar(narrow, side);
      assert.ok(!ids.includes(NEW_CHAT), `${name}, narrow ${narrow}: no button`);
      assert.ok(!side.agents.controls().some((c) => c.id === NEW_CHAT), `${name}, narrow ${narrow}: no keyboard stop`);
      side.agents.resolve();
      for (let i = 0; i < 50 && side.agents.key({ key: "tab", modifiers: { shift: true } }, cx); i += 1);
      assert.notEqual(side.agents.at.id, NEW_CHAT, `${name}, narrow ${narrow}: Shift-Tab stops short of it`);
      assert.deepEqual(live.overlays, [], `${name}, narrow ${narrow}: nothing opens agent-chat`);
    }
  }
});

const { closableSpaces, idleTime, IDLE_SETTING, DEFAULT_IDLE_MINUTES } = await import("../mods/agent-inbox/cleanup.js");
const zsh = { key: "zsh", name: "zsh", shell: true, agent: false };
const shellPane = (extra = {}) => ({ pane: "p5", terminal: "t5", tab: "tab3", title: "zsh", name: null, program: zsh, status: "idle", cwd: "/work/billing", focused: false, ...extra });
const SEEN = { chat1: { session: SESSION, title: "Fix the checkout test" } };
const closable = (seen = SEEN) => [...closableSpaces({ ...inputs(), agents: live.agents }, seen, globalThis.host.home())].sort();

const SPACES = [{ id: "s1", name: "acme-shop", machine: null, tabs: [{ id: "tab1", index: 1, name: "1" }, { id: "tab2", index: 2, name: "api" }] }, { id: "s2", name: "billing", machine: null, tabs: [{ id: "tab3", index: 1, name: "1" }] }];

function quietSpaces() {
  live.spaces = SPACES.map((space) => ({ ...space }));
  live.store[HOSTED_KEY] = { chat1: { session: SESSION, machine: null } };
  live.agents = [];
  live.terminals = [];
  live.panes = [chatPane(), shellPane({ pane: "p4", terminal: "t4", tab: "tab2", cwd: "/work/acme" }), shellPane()];
}

test("a space whose panes are only ended chats and idle shells can be closed, and one where another agent or a busy terminal runs cannot", () => {
  quietSpaces();
  assert.deepEqual(closable(), ["s1", "s2"], "an ended chat alone, and an idle shell alone");
  const blocked = (why, change) => {
    quietSpaces();
    change();
    assert.deepEqual(closable(), ["s2"], why);
  };
  blocked("a terminal agent in the space", () => { live.agents = [agent()]; live.panes.push(termPane()); });
  blocked("a terminal agent Herdr lists for the space", () => { live.agents = [agent({ pane: "p-hidden" })]; });
  blocked("an agent program in a pane", () => live.panes.push(termPane({ pane: "p6", terminal: "t6", tab: "tab2" })));
  blocked("another live chat", () => {
    live.panes.push(chatPane({ pane: "chat2", tab: "tab2" }));
    live.store[HOSTED_KEY] = { ...live.store[HOSTED_KEY], chat2: { session: OTHER, machine: null } };
    live.terminals = [host({ address: "t8", labels: { [SESSION_LABEL]: OTHER }, status: "idle" })];
  });
  blocked("a terminal running a program", () => live.panes.push(shellPane({ pane: "p6", terminal: "t6", tab: "tab2", program: { key: "vim", name: "vim", shell: false, agent: false } })));
  blocked("a shell that works", () => live.panes.push(shellPane({ pane: "p6", terminal: "t6", tab: "tab2", status: "working" })));
  quietSpaces();
  live.panes.push(shellPane({ pane: "p6", terminal: "t6", tab: "tab2", cwd: "/work/acme" }));
  live.panes.push(chatPane({ pane: "chat2", tab: "tab2" }));
  live.store[HOSTED_KEY] = { ...live.store[HOSTED_KEY], chat2: { session: OTHER, machine: null } };
  assert.deepEqual(closable({ ...SEEN, chat2: { session: OTHER, title: null } }), ["s1", "s2"], "a second ended chat and an idle shell beside it");
});

test("a space whose activity cannot be read, or the home space, is never offered for closing", () => {
  const never = (why, change, seen = SEEN) => {
    quietSpaces();
    change();
    assert.deepEqual(closable(seen), ["s2"], why);
  };
  never("a chat the list never saw live", () => {}, {});
  never("a chat hosted on another machine", () => { live.store[HOSTED_KEY] = { chat1: { session: SESSION, machine: "box" } }; });
  never("a chat with no hosted session", () => { live.store[HOSTED_KEY] = {}; });
  never("a live chat with an unknown status", () => { live.terminals = [host({ status: "error" })]; });
  never("a terminal with no program", () => live.panes.push(shellPane({ pane: "p6", terminal: "t6", tab: "tab2", program: null })));
  never("a pane of another mod", () => live.panes.push({ pane: "web1", terminal: null, mod: "browser", tab: "tab2" }));
  never("a pane that is neither a terminal nor a mod", () => live.panes.push({ pane: "x1", terminal: null, tab: "tab2" }));
  never("a space on another machine", () => { live.spaces = [{ ...live.spaces[0], machine: "box" }, live.spaces[1]]; });
  never("a space with no tab list", () => { live.spaces = [{ ...live.spaces[0], tabs: undefined }, live.spaces[1]]; });
  never("the home space by its label", () => { live.spaces = [{ ...live.spaces[0], name: "~" }, live.spaces[1]]; });
  never("the home space by its folder", () => { live.spaces = [{ ...live.spaces[0], folder: "/Users/mike" }, live.spaces[1]]; });
  never("a space with a pane in the home folder", () => live.panes.push(shellPane({ pane: "p6", terminal: "t6", tab: "tab2", cwd: "/Users/mike" })));
  quietSpaces();
  live.panes = [chatPane(), shellPane()];
  assert.deepEqual(closable(), ["s2"], "a tab with no pane listed");
  quietSpaces();
  live.panes = live.panes.slice(0, 2);
  assert.deepEqual(closable(), ["s1"], "a space with no pane listed");
  quietSpaces();
  live.spaces = [{ ...live.spaces[0], tabs: [] }, live.spaces[1]];
  live.panes = [shellPane()];
  assert.deepEqual(closable(), ["s2"], "a space with no tab");
  for (const value of [null, undefined, ""]) {
    globalThis.host.home = () => value;
    quietSpaces();
    assert.deepEqual(closable(), [], `no home folder: ${value}`);
  }
});

function hoverQuietEnded() {
  quietSpaces();
  live.terminals = [host()];
  const list = newList();
  paint(false, list);
  live.terminals = [];
  paint(false, list);
  list.hovered = ENDED;
  const drawn = paint(false, list);
  live.commands = [];
  return { list, ...drawn };
}

test("an Ended row offers Close space when nothing else runs in its space, and a click closes that space", () => {
  const { ids, clicks } = hoverQuietEnded();
  assert.ok(ids.includes(`close-space-${ENDED}`));
  clicks.get(`close-space-${ENDED}`)({}, cx);
  assert.deepEqual(live.commands, [["space.close", { id: "s1" }]]);
});

test("an Ended row offers no Close space while another agent or a busy terminal is in its space", () => {
  const { list } = hoverQuietEnded();
  live.agents = [agent()];
  live.panes.push(termPane());
  assert.ok(!paint(false, list).ids.includes(`close-space-${ENDED}`), "a terminal agent");
  live.agents = [];
  live.panes = [chatPane(), shellPane({ tab: "tab2", program: { key: "vim", name: "vim", shell: false, agent: false } })];
  assert.ok(!paint(false, list).ids.includes(`close-space-${ENDED}`), "a terminal running a program");
});

test("Close space checks the space again at the click, and closes nothing once something runs there", () => {
  const { clicks } = hoverQuietEnded();
  live.panes.push(shellPane({ pane: "p6", terminal: "t6", tab: "tab2", status: "working" }));
  clicks.get(`close-space-${ENDED}`)({}, cx);
  assert.deepEqual(live.commands, []);
});

const MINUTE = 60000;
const IDLE_HEADING = "agent-section-idle-spaces";

function idleSetup(t) {
  const clock = clocked(t, 1000);
  live.agents = [];
  live.terminals = [];
  live.store[HOSTED_KEY] = {};
  live.panes = [shellPane()];
  return clock;
}

test("a space with no agent and no busy terminal shows under the idle heading once it has been quiet for the idle time", (t) => {
  const clock = idleSetup(t);
  const list = newList();
  assert.ok(!paint(false, list).ids.includes(IDLE_HEADING), "just seen quiet");
  clock.now += DEFAULT_IDLE_MINUTES * MINUTE - 1;
  assert.ok(!paint(false, list).ids.includes(IDLE_HEADING), "a ms short of the idle time");
  clock.now += 1;
  const { ids, clicks } = paint(false, list);
  assert.ok(ids.includes(IDLE_HEADING), "at the idle time");
  assert.ok(!ids.includes("idle-space-s2"), "the heading starts folded");
  clicks.get(IDLE_HEADING)({}, cx);
  assert.ok(paint(false, list).ids.includes("idle-space-s2"), "opened");
});

test("activity in a space restarts its idle time, and a space that cannot be closed never shows under the idle heading", (t) => {
  const clock = idleSetup(t);
  const list = newList();
  list.idleSpacesOpen = true;
  paint(false, list);
  clock.now += 20 * MINUTE;
  live.panes = [shellPane({ status: "working" })];
  paint(false, list);
  live.panes = [shellPane()];
  paint(false, list);
  clock.now += 20 * MINUTE;
  assert.ok(!paint(false, list).ids.includes("idle-space-s2"), "quiet 20 minutes since the shell worked");
  clock.now += 10 * MINUTE;
  assert.ok(paint(false, list).ids.includes("idle-space-s2"), "quiet 30 minutes");
  live.spaces = [live.spaces[0], { ...live.spaces[1], name: "~" }];
  clock.now += 60 * MINUTE;
  assert.ok(!paint(false, list).ids.includes(IDLE_HEADING), "the home space");
});

test("each idle space closes on its own, and Close all closes every idle space listed", (t) => {
  const clock = idleSetup(t);
  live.panes = [shellPane(), shellPane({ pane: "p6", terminal: "t6", tab: "tab1", cwd: "/work/acme" }), shellPane({ pane: "p4", terminal: "t4", tab: "tab2", cwd: "/work/acme" })];
  const list = newList();
  list.idleSpacesOpen = true;
  paint(false, list);
  clock.now += DEFAULT_IDLE_MINUTES * MINUTE;
  list.hovered = "space:s2";
  const { ids, clicks } = paint(false, list);
  assert.ok(ids.includes("idle-space-s1") && ids.includes("idle-space-s2"));
  live.commands = [];
  clicks.get("close-idle-s2")({}, cx);
  assert.deepEqual(live.commands, [["space.close", { id: "s2" }]]);
  live.commands = [];
  clicks.get("close-idle-spaces")({}, cx);
  assert.deepEqual(live.commands, [["space.close", { id: "s1" }], ["space.close", { id: "s2" }]]);
  live.commands = [];
  live.panes.push(shellPane({ pane: "p7", terminal: "t7", tab: "tab2", status: "working" }));
  clicks.get("close-idle-spaces")({}, cx);
  assert.deepEqual(live.commands, [["space.close", { id: "s2" }]], "Close all checks each space again at the click");
});

test("the idle heading's open or folded state persists across a restart, and Close all shows only while it is open", (t) => {
  const clock = idleSetup(t);
  const first = newList(true);
  paint(false, first);
  clock.now += DEFAULT_IDLE_MINUTES * MINUTE;
  const folded = paint(false, first);
  assert.ok(!folded.ids.includes("close-idle-spaces"));
  folded.clicks.get(IDLE_HEADING)({}, cx);
  assert.equal(memory.get("spaces.idle.open"), "true");
  const second = newList(true);
  paint(false, second);
  clock.now += DEFAULT_IDLE_MINUTES * MINUTE;
  const open = paint(false, second);
  assert.ok(open.ids.includes("idle-space-s2") && open.ids.includes("close-idle-spaces"), "a new list opens it again");
  open.clicks.get(IDLE_HEADING)({}, cx);
  assert.equal(memory.get("spaces.idle.open"), "false");
});

test("the idle time is 30 minutes by default and takes a positive number of minutes from the setting", () => {
  assert.equal(IDLE_SETTING, "agent-inbox.idleMinutes");
  const fallback = DEFAULT_IDLE_MINUTES * MINUTE;
  for (const text of [null, "", "not json", "[]", "{}", JSON.stringify({ [IDLE_SETTING]: "10" }), JSON.stringify({ [IDLE_SETTING]: 0 }), JSON.stringify({ [IDLE_SETTING]: -5 }), JSON.stringify({ [IDLE_SETTING]: null }), '{"agent-inbox.idleMinutes": 1e999}']) {
    assert.equal(idleTime(text), fallback, String(text));
  }
  assert.equal(idleTime(JSON.stringify({ [IDLE_SETTING]: 10 })), 10 * MINUTE);
  assert.equal(idleTime(JSON.stringify({ zoom: 1, [IDLE_SETTING]: 0.5 })), MINUTE / 2);
});

test("the list reads the idle time from the app's settings.json, and an unreadable file keeps the default", async (t) => {
  const clock = idleSetup(t);
  const reads = [];
  globalThis.host.readTextFile = (path) => { reads.push(path); return JSON.stringify({ [IDLE_SETTING]: 5 }); };
  const pending = [];
  const notes = [];
  const context = { timer: { every() {} }, spawn: (job) => pending.push(job({ notify: () => notes.push(true) })) };
  const list = new AgentList(context, true);
  await Promise.all(pending);
  assert.deepEqual(reads, ["/Users/mike/.config/herdr-app/settings.json"]);
  assert.equal(notes.length, 1);
  list.idleSpacesOpen = true;
  paint(false, list);
  clock.now += 5 * MINUTE;
  assert.ok(paint(false, list).ids.includes("idle-space-s2"), "quiet for the set 5 minutes");
  globalThis.host.readTextFile = () => { throw new Error("gone"); };
  pending.length = 0;
  list.loadIdleTime(context);
  await Promise.all(pending);
  assert.equal(list.idleMs, DEFAULT_IDLE_MINUTES * MINUTE);
});

test("the list reads the setting again every 30 seconds, so a changed idle time applies without a restart", async (t) => {
  const clock = idleSetup(t);
  const pending = [];
  const ticks = [];
  const context = { timer: { every: (ms, tick) => ticks.push([ms, tick]) }, spawn: (job) => pending.push(job(context)), notify() {} };
  const list = new AgentList(context, true);
  await Promise.all(pending);
  list.idleSpacesOpen = true;
  paint(false, list);
  clock.now += 10 * MINUTE;
  assert.ok(!paint(false, list).ids.includes("idle-space-s2"), "10 minutes is short of the default");
  globalThis.host.readTextFile = () => JSON.stringify({ [IDLE_SETTING]: 10 });
  const [ms, tick] = ticks.find(([ms]) => ms === 30000);
  assert.equal(ms, 30000);
  pending.length = 0;
  tick(context);
  await Promise.all(pending);
  assert.ok(paint(false, list).ids.includes("idle-space-s2"), "10 minutes meets the new idle time");
});

const { execFile, execFileSync } = await import("node:child_process");
const { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const { AgentFigures, FALLBACK, locate, readFigures } = await import("../mods/agent-inbox/figures.js");

const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: gitEnv, stdio: "pipe" }).toString();
const realExec = (calls = []) => (command, args, { cwd, on }) => {
  calls.push({ command, args, cwd, on });
  return new Promise((resolve, reject) => execFile(command, args, { cwd, env: gitEnv }, (error, stdout, stderr) => {
    if (error && typeof error.code !== "number") reject(error);
    else resolve({ code: error ? error.code : 0, stdout, stderr });
  }));
};

function repos(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agent-inbox-figures-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const upstream = join(root, "acme-shop.git");
  git(root, "init", "-q", "--bare", "-b", "main", upstream);
  const seed = join(root, "seed");
  git(root, "clone", "-q", upstream, seed);
  writeFileSync(join(seed, "README.md"), "hello\n");
  git(seed, "add", "README.md");
  git(seed, "commit", "-q", "-m", "first");
  git(seed, "push", "-q", "origin", "main");
  const clone = (name) => {
    const path = join(root, name);
    git(root, "clone", "-q", upstream, path);
    return path;
  };
  return { root, clone };
}

const gitFigures = (extra) => ({ project: "acme-shop", git: true, branch: "main", detached: false, changes: 0, upstream: true, unpushed: 0, ...extra });

test("a repo with changes holds its repository's name, its branch, its uncommitted change count and its unpushed commit count", async (t) => {
  const { clone } = repos(t);
  const folder = clone("acme-shop");
  writeFileSync(join(folder, "a.txt"), "a\n");
  git(folder, "add", "a.txt");
  git(folder, "commit", "-q", "-m", "local");
  writeFileSync(join(folder, "README.md"), "changed\n");
  writeFileSync(join(folder, "new.txt"), "new\n");
  writeFileSync(join(folder, "staged.txt"), "staged\n");
  git(folder, "add", "staged.txt");
  const calls = [];
  globalThis.host.exec = realExec(calls);
  const { figures, repo } = await readFigures(null, folder);
  assert.deepEqual(figures, gitFigures({ changes: 3, unpushed: 1 }));
  assert.equal(repo, join(folder, ".git"));
  assert.ok(calls.every((call) => call.cwd === folder && call.on === null));
});

test("a clean repo in step with its upstream holds zero changes and zero unpushed, and a folder below the top reads the same repo", async (t) => {
  const { clone } = repos(t);
  const folder = clone("work-copy");
  mkdirSync(join(folder, "src"));
  globalThis.host.exec = realExec();
  assert.deepEqual((await readFigures(null, folder)).figures, gitFigures({ project: "work-copy" }));
  assert.deepEqual((await readFigures(null, join(folder, "src"))).figures, gitFigures({ project: "work-copy" }));
});

test("a branch with no upstream is marked as having none instead of holding zero unpushed, and a detached HEAD has no branch and the detached mark", async (t) => {
  const { clone } = repos(t);
  const folder = clone("acme-shop");
  git(folder, "checkout", "-q", "-b", "feature");
  writeFileSync(join(folder, "b.txt"), "b\n");
  git(folder, "add", "b.txt");
  git(folder, "commit", "-q", "-m", "feature work");
  globalThis.host.exec = realExec();
  assert.deepEqual((await readFigures(null, folder)).figures, gitFigures({ branch: "feature", upstream: false, unpushed: null }));
  git(folder, "checkout", "-q", "--detach");
  assert.deepEqual((await readFigures(null, folder)).figures, gitFigures({ branch: null, detached: true, upstream: false, unpushed: null }));
});

test("a branch with no configured upstream measures its unpushed commits against git's push destination when that remote branch exists, and is marked as having none when it does not", async (t) => {
  const { clone } = repos(t);
  const folder = clone("acme-shop");
  git(folder, "config", "push.default", "current");
  git(folder, "checkout", "-q", "-b", "feature");
  writeFileSync(join(folder, "b.txt"), "b\n");
  git(folder, "add", "b.txt");
  git(folder, "commit", "-q", "-m", "feature work");
  globalThis.host.exec = realExec();
  assert.deepEqual((await readFigures(null, folder)).figures, gitFigures({ branch: "feature", upstream: false, unpushed: null }), "no remote branch yet");
  git(folder, "push", "-q", "origin", "feature");
  assert.throws(() => git(folder, "config", "branch.feature.merge"));
  assert.deepEqual((await readFigures(null, folder)).figures, gitFigures({ branch: "feature" }));
  writeFileSync(join(folder, "c.txt"), "c\n");
  git(folder, "add", "c.txt");
  git(folder, "commit", "-q", "-m", "more work");
  assert.deepEqual((await readFigures(null, folder)).figures, gitFigures({ branch: "feature", unpushed: 1 }));
});

test("a configured upstream wins over git's push destination when both exist", async (t) => {
  const { clone } = repos(t);
  const folder = clone("acme-shop");
  git(folder, "config", "push.default", "current");
  git(folder, "checkout", "-q", "-b", "feature", "--track", "origin/main");
  writeFileSync(join(folder, "b.txt"), "b\n");
  git(folder, "add", "b.txt");
  git(folder, "commit", "-q", "-m", "feature work");
  git(folder, "push", "-q", "origin", "feature");
  globalThis.host.exec = realExec();
  assert.deepEqual((await readFigures(null, folder)).figures, gitFigures({ branch: "feature", unpushed: 1 }));
});

test("a linked worktree takes its main repository's name as its project", async (t) => {
  const { root, clone } = repos(t);
  const folder = clone("acme-shop");
  const tree = join(root, "cards");
  git(folder, "worktree", "add", "-q", "-b", "cards", tree);
  globalThis.host.exec = realExec();
  assert.deepEqual((await readFigures(null, tree)).figures, gitFigures({ branch: "cards", upstream: false, unpushed: null }));
});

test("a folder outside git holds its folder's name as its project and no branch or counts", async (t) => {
  const { root } = repos(t);
  const folder = join(root, "notes");
  mkdirSync(folder);
  globalThis.host.exec = realExec();
  const { figures, repo } = await readFigures(null, folder);
  assert.deepEqual(figures, { project: "notes", git: false, branch: null, detached: false, changes: null, upstream: null, unpushed: null });
  assert.equal(repo, null);
});

test("a git call that cannot run or fails for another reason gives no figures, and the last figures read stay", async () => {
  const list = new AgentFigures();
  const pending = [];
  const cx = { spawn: (job) => pending.push(job(cx)), notify() {} };
  live.terminals = [{ address: "t1", state: "live", cwd: "/work/acme" }];
  const known = gitFigures({ changes: 2 });
  globalThis.host.exec = async (_c, args) => args.includes("status")
    ? { code: 0, stdout: "# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +0 -0\n1 .M N... 100644 100644 100644 a a README.md\n? new.txt\n", stderr: "" }
    : { code: 0, stdout: "/work/acme-shop/.git\n", stderr: "" };
  globalThis.host.watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
  list.tick([agent()], inputs(), cx);
  await Promise.all(pending);
  assert.deepEqual(list.of(agent()), known);
  for (const broken of [
    async () => { throw new Error("machine unreachable"); },
    async () => ({ code: 128, stdout: "", stderr: "fatal: detected dubious ownership" }),
    async (_c, args) => args.includes("status") ? { code: 0, stdout: "1 .M N... README.md\n", stderr: "" } : { code: 0, stdout: "/work/acme-shop/.git\n", stderr: "" },
  ]) {
    globalThis.host.exec = broken;
    await assert.rejects(readFigures(null, "/work/acme"));
    pending.length = 0;
    list.refresh(["[null,\"/work/acme\"]"], cx);
    await Promise.all(pending);
    assert.deepEqual(list.of(agent()), known);
  }
});

test("each agent is read in its own terminal's folder on its own machine, a chat in its host's folder, and an ended chat in its space's folder", () => {
  live.terminals = [{ address: "t1", state: "live", cwd: "/work/acme" }, { address: "devbox/t4", state: "live", cwd: "/srv/api" }, host({ cwd: "/work/chat" })];
  live.panes = [termPane({ cwd: "/elsewhere" }), chatPane(), termPane({ pane: "p7", terminal: "t7", tab: "tab3", cwd: "/work/billing" })];
  live.spaces = [...live.spaces, { id: "s3", name: "api", machine: "devbox", tabs: [{ id: "tab4", index: 1, name: "1" }] }];
  assert.deepEqual(locate(agent(), inputs()), { machine: null, cwd: "/work/acme" });
  assert.deepEqual(locate(agent({ address: "devbox/t4", pane: "p4", space: "s3", tab: "tab4" }), inputs()), { machine: "devbox", cwd: "/srv/api" });
  assert.deepEqual(locate(agent({ address: "t9", pane: "chat1" }), inputs()), { machine: null, cwd: "/work/chat" });
  assert.deepEqual(locate(agent({ address: "t7", pane: "p7", space: "s2", tab: "tab3" }), inputs()), { machine: null, cwd: "/work/billing" });
  assert.deepEqual(locate(agent({ address: "ended:chat1", pane: "chat1" }), inputs()), { machine: null, cwd: "/elsewhere" });
  assert.equal(locate(agent({ address: "ended:chat9", pane: "chat9", space: "gone" }), inputs()), null);
});

test("an agent whose program runs in another folder than its terminal's shell is read in the program's folder, and falls back to the terminal's folder, then its pane's, when Herdr tells no program folder", () => {
  live.terminals = [
    { address: "t1", state: "live", cwd: "/work/shell", foreground: { pid: 2, name: "claude", argv: ["claude"], cwd: "/work/acme" } },
    { address: "devbox/t4", state: "live", cwd: "/srv/shell", foreground: { pid: 3, name: "claude", argv: ["claude"], cwd: "/srv/api" } },
    { address: "t2", state: "live", cwd: "/work/billing", foreground: null },
    { address: "t3", state: "live", cwd: "/work/shop", foreground: { pid: 4, name: "zsh", argv: ["zsh"], cwd: "" } },
    { address: "t5", state: "live" },
  ];
  live.panes = [termPane({ pane: "p5", terminal: "t5", cwd: "/work/pane" })];
  live.spaces = [...live.spaces, { id: "s3", name: "api", machine: "devbox", tabs: [{ id: "tab4", index: 1, name: "1" }] }];
  assert.deepEqual(locate(agent(), inputs()), { machine: null, cwd: "/work/acme" });
  assert.deepEqual(locate(agent({ address: "devbox/t4", pane: "p4", space: "s3", tab: "tab4" }), inputs()), { machine: "devbox", cwd: "/srv/api" });
  assert.deepEqual(locate(agent({ address: "t2", pane: "p2" }), inputs()), { machine: null, cwd: "/work/billing" });
  assert.deepEqual(locate(agent({ address: "t3", pane: "p3" }), inputs()), { machine: null, cwd: "/work/shop" });
  assert.deepEqual(locate(agent({ address: "t5", pane: "p5" }), inputs()), { machine: null, cwd: "/work/pane" });
});

test("an agent whose program changes folder is read again in the new folder", () => {
  const list = new AgentFigures();
  live.terminals = [{ address: "t1", state: "live", cwd: "/work/shell", foreground: { pid: 2, name: "claude", argv: ["claude"], cwd: "/work/acme" } }];
  assert.deepEqual([...list.due([agent()], inputs(), 0)], [JSON.stringify([null, "/work/acme"])]);
  list.checked[JSON.stringify([null, "/work/acme"])] = 0;
  live.terminals[0].foreground.cwd = "/work/billing";
  assert.deepEqual([...list.due([agent()], inputs(), 1000)], [JSON.stringify([null, "/work/billing"])]);
});

test("figures are read once for a new folder, again when the agent moves to another folder or stops working, and otherwise only after the fallback interval", () => {
  const list = new AgentFigures();
  live.terminals = [{ address: "t1", state: "live", cwd: "/work/acme" }, { address: "t2", state: "live", cwd: "/work/acme" }];
  const both = [agent(), agent({ address: "t2", pane: "p2" })];
  const acme = JSON.stringify([null, "/work/acme"]);
  const due = (now, agents = both) => [...list.due(agents, inputs(), now)];
  assert.deepEqual(due(0), [acme], "one read for two agents in one folder");
  list.checked[acme] = 0;
  assert.deepEqual(due(1000), [], "no new read on the next tick");
  assert.deepEqual(due(FALLBACK), [], "not before the fallback interval");
  assert.deepEqual(due(FALLBACK + 1), [acme], "after the fallback interval");
  list.checked[acme] = FALLBACK * 5;
  assert.deepEqual(due(FALLBACK * 5), [], "no read inside the interval");
  assert.deepEqual(due(FALLBACK * 5, [agent({ status: "idle" }), both[1]]), [acme], "the agent stopped working");
  assert.deepEqual(due(FALLBACK * 5, [agent({ status: "idle" }), both[1]]), [], "only on the change of status");
  live.terminals[0].cwd = "/work/billing";
  assert.deepEqual(due(FALLBACK * 5), [JSON.stringify([null, "/work/billing"])], "the agent moved to another folder");
});

test("the list draws with no git call, however often it redraws, and the timer reads the figures into the list, then again when the repository changes", async (t) => {
  const { clone } = repos(t);
  const folder = clone("acme-shop");
  live.terminals = [{ address: "t1", state: "live", cwd: folder }];
  const calls = [];
  globalThis.host.exec = realExec(calls);
  const watches = [];
  globalThis.host.watchFolder = (path) => {
    let fire;
    const watch = Object.assign(new Promise((resolve) => { fire = resolve; }), { cancel() {} });
    watches.push({ path, fire: () => fire([path]) });
    return watch;
  };
  const pending = [];
  const ticks = [];
  const notes = [];
  const context = { timer: { every: (ms, tick) => ticks.push([ms, tick]) }, spawn: (job) => pending.push(job(context)), notify: () => notes.push(true) };
  const list = new AgentList(context, true);
  await Promise.all(pending);
  for (let i = 0; i < 5; i++) paint(false, list);
  assert.equal(calls.length, 0);
  assert.equal(list.figures.of(agent()), null);
  const [, tick] = ticks.find(([ms]) => ms === 1000);
  pending.length = 0;
  tick(context);
  await Promise.all(pending);
  assert.deepEqual(list.figures.of(agent()), gitFigures());
  assert.equal(notes.length, 1);
  const read = calls.length;
  for (let i = 0; i < 5; i++) paint(false, list);
  assert.equal(calls.length, read);
  assert.deepEqual(watches.map((w) => w.path), [join(folder, ".git")]);
  writeFileSync(join(folder, "a.txt"), "a\n");
  git(folder, "add", "a.txt");
  git(folder, "commit", "-q", "-m", "local");
  pending.length = 0;
  watches[0].fire();
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.all(pending);
  assert.deepEqual(list.figures.of(agent()), gitFigures({ unpushed: 1 }));
});

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
const keyOf = (cwd, machine = null) => JSON.stringify([machine, cwd]);
const at = (address, cwd) => {
  live.terminals = [...live.terminals.filter((t) => t.address !== address), { address, state: "live", cwd }];
  return agent({ address, pane: address });
};

function figuresRig() {
  const rig = { calls: [], held: [], watches: [], notes: [], peak: 0, hold: false, changes: {}, repoOf: (cwd) => `${cwd.replace(/\/src$/, "")}/.git` };
  globalThis.host.exec = (_command, args, { cwd, on }) => {
    rig.calls.push({ args, cwd, on });
    const answer = () => args.includes("status")
      ? { code: 0, stdout: `# branch.oid abc\n# branch.head main\n# branch.upstream origin/main\n# branch.ab +0 -0\n${"? new.txt\n".repeat(rig.changes[cwd] ?? 0)}`, stderr: "" }
      : rig.repoOf(cwd) ? { code: 0, stdout: `${rig.repoOf(cwd)}\n`, stderr: "" } : { code: 128, stdout: "", stderr: "fatal: not a git repository (or any of the parent directories): .git" };
    if (!rig.hold) return Promise.resolve(answer());
    return new Promise((resolve) => {
      rig.held.push({ cwd, release: () => resolve(answer()) });
      rig.peak = Math.max(rig.peak, rig.inFlight().length);
    });
  };
  globalThis.host.watchFolder = (path) => {
    const record = { path, cancelled: false };
    const watch = new Promise((resolve, reject) => { record.fire = () => resolve([path]); record.fail = () => reject(new Error("cannot watch")); });
    watch.cancel = () => { record.cancelled = true; };
    record.watch = watch;
    rig.watches.push(record);
    return watch;
  };
  rig.cx = { spawn: (job) => { job(rig.cx); }, notify: () => rig.notes.push(true) };
  rig.list = new AgentFigures();
  rig.tick = (agents) => rig.list.tick(agents, inputs(), rig.cx);
  rig.inFlight = () => [...new Set(rig.held.map((h) => h.cwd))];
  rig.release = () => rig.held.splice(0).forEach((h) => h.release());
  rig.read = (cwd) => rig.calls.filter((c) => c.cwd === cwd).length;
  rig.left = (key) => [key in rig.list.figures, key in rig.list.checked, key in rig.list.repos];
  return rig;
}

test("when an agent leaves, its folder's figures, check time and repository go, and the watcher stops only when the last folder on that repository goes", async () => {
  const rig = figuresRig();
  live.terminals = [];
  const one = at("t1", "/work/acme");
  const two = at("t2", "/work/acme/src");
  const three = at("t3", "/work/billing");
  rig.tick([one, two, three]);
  await settle();
  assert.deepEqual(rig.watches.map((w) => w.path), ["/work/acme/.git", "/work/billing/.git"]);
  assert.deepEqual(rig.left(keyOf("/work/acme/src")), [true, true, true]);
  rig.tick([one, three]);
  assert.deepEqual(rig.left(keyOf("/work/acme/src")), [false, false, false]);
  assert.deepEqual(rig.left(keyOf("/work/acme")), [true, true, true]);
  assert.deepEqual(rig.watches.map((w) => w.cancelled), [false, false], "another folder still uses the repository");
  rig.tick([three]);
  assert.deepEqual(rig.left(keyOf("/work/acme")), [false, false, false]);
  assert.deepEqual(rig.watches.map((w) => w.cancelled), [true, false]);
  assert.ok(!rig.list.watching.has("/work/acme/.git"));
  assert.ok(rig.list.watching.has("/work/billing/.git"));
});

test("an agent that leaves while its folder's read is in flight leaves no figures, check time, repository or watcher, and no redraw", async () => {
  const rig = figuresRig();
  rig.hold = true;
  const one = at("t1", "/work/acme");
  rig.tick([one]);
  await settle();
  assert.deepEqual(rig.inFlight(), ["/work/acme"]);
  rig.tick([]);
  rig.release();
  await settle();
  assert.deepEqual(rig.left(keyOf("/work/acme")), [false, false, false]);
  assert.equal(rig.watches.length, 0);
  assert.equal(rig.notes.length, 0);
});

test("a folder whose agent leaves before its check starts runs no git and leaves nothing behind, whether it waited in a running batch or in the queue", async () => {
  const rig = figuresRig();
  rig.hold = true;
  const agents = ["a", "b", "c", "d", "e", "f"].map((name, i) => at(`t${i + 1}`, `/work/${name}`));
  rig.tick(agents);
  await settle();
  assert.deepEqual(rig.inFlight(), ["/work/a", "/work/b", "/work/c", "/work/d"]);
  rig.tick(agents.filter((_, i) => i !== 4));
  const late = at("t7", "/work/g");
  rig.tick([...agents.filter((_, i) => i !== 4), late]);
  rig.tick(agents.filter((_, i) => i !== 4));
  rig.hold = false;
  rig.release();
  await settle();
  for (const cwd of ["/work/e", "/work/g"]) {
    assert.equal(rig.read(cwd), 0, cwd);
    assert.deepEqual(rig.left(keyOf(cwd)), [false, false, false], cwd);
    assert.ok(!rig.watches.some((w) => w.path === `${cwd}/.git`), cwd);
  }
  assert.ok(rig.list.figures[keyOf("/work/f")], "the folder that stayed is still read");
});

test("a read that gives the same figures as before does not redraw the list, and a read that gives new figures does", async () => {
  const rig = figuresRig();
  const one = at("t1", "/work/acme");
  rig.tick([one]);
  await settle();
  assert.equal(rig.notes.length, 1);
  rig.list.refresh([keyOf("/work/acme")], rig.cx);
  await settle();
  assert.equal(rig.read("/work/acme"), 4);
  assert.equal(rig.notes.length, 1);
  rig.changes["/work/acme"] = 2;
  rig.list.refresh([keyOf("/work/acme")], rig.cx);
  await settle();
  assert.equal(rig.notes.length, 2);
});

test("an agent on a remote machine is read on that machine, gets no repository entry and is never watched", async () => {
  const rig = figuresRig();
  const remote = at("devbox/t4", "/srv/api");
  rig.tick([remote]);
  await settle();
  assert.ok(rig.calls.length > 0 && rig.calls.every((c) => c.on === "devbox"));
  assert.ok(rig.list.figures[keyOf("/srv/api", "devbox")]);
  assert.deepEqual(rig.list.repos, {});
  assert.equal(rig.watches.length, 0);
});

test("a repository watch that fails is dropped, so the next read watches the repository again", async () => {
  const rig = figuresRig();
  const one = at("t1", "/work/acme");
  rig.tick([one]);
  await settle();
  assert.ok(rig.list.watching.has("/work/acme/.git"));
  rig.watches[0].fail();
  await settle();
  assert.ok(!rig.list.watching.has("/work/acme/.git"));
  rig.list.refresh([keyOf("/work/acme")], rig.cx);
  await settle();
  assert.deepEqual(rig.watches.map((w) => w.path), ["/work/acme/.git", "/work/acme/.git"]);
  assert.ok(rig.list.watching.has("/work/acme/.git"));
});

test("a watch that fires after its folder has left the repository reads nothing and stops watching", async () => {
  const rig = figuresRig();
  const one = at("t1", "/work/acme");
  rig.tick([one]);
  await settle();
  rig.repoOf = () => null;
  rig.list.refresh([keyOf("/work/acme")], rig.cx);
  await settle();
  assert.equal(rig.list.figures[keyOf("/work/acme")].git, false);
  const reads = rig.calls.length;
  rig.watches[0].fire();
  await settle();
  assert.equal(rig.calls.length, reads);
  assert.equal(rig.watches.length, 1);
  assert.ok(!rig.list.watching.has("/work/acme/.git"));
});

test("an old watcher that fires after its agent came back on the same repository adds no watch, runs no git and leaves the current watcher in place", async () => {
  const rig = figuresRig();
  const one = at("t1", "/work/acme");
  rig.tick([one]);
  await settle();
  rig.tick([]);
  rig.tick([one]);
  await settle();
  assert.deepEqual(rig.watches.map((w) => w.cancelled), [true, false]);
  assert.equal(rig.list.watching.get("/work/acme/.git"), rig.watches[1].watch);
  const reads = rig.calls.length;
  rig.watches[0].fire();
  await settle();
  assert.equal(rig.watches.length, 2);
  assert.equal(rig.calls.length, reads);
  assert.equal(rig.list.watching.get("/work/acme/.git"), rig.watches[1].watch);
  assert.ok(!rig.watches[1].cancelled);
});

test("a read that fails does not redraw the list, whether the folder had figures before or not", async () => {
  const rig = figuresRig();
  const working = globalThis.host.exec;
  let failed = 0;
  const broken = async () => { failed++; throw new Error("machine unreachable"); };
  const one = at("t1", "/work/acme");
  globalThis.host.exec = broken;
  rig.tick([one]);
  await settle();
  assert.ok(failed > 0);
  assert.equal(rig.list.of(one), null);
  assert.equal(rig.notes.length, 0);
  globalThis.host.exec = working;
  rig.list.refresh([keyOf("/work/acme")], rig.cx);
  await settle();
  assert.equal(rig.notes.length, 1);
  const known = rig.list.of(one);
  rig.changes["/work/acme"] = 2;
  failed = 0;
  globalThis.host.exec = broken;
  rig.list.refresh([keyOf("/work/acme")], rig.cx);
  await settle();
  assert.ok(failed > 0);
  assert.deepEqual(rig.list.of(one), known);
  assert.equal(rig.notes.length, 1);
});

test("one watch fire on a repository that two folders share reads both folders, through one watcher", async () => {
  const rig = figuresRig();
  const one = at("t1", "/work/acme");
  const two = at("t2", "/work/acme/src");
  rig.tick([one, two]);
  await settle();
  assert.equal(rig.watches.length, 1);
  rig.watches[0].fire();
  await settle();
  assert.equal(rig.read("/work/acme"), 4);
  assert.equal(rig.read("/work/acme/src"), 4);
  assert.deepEqual(rig.watches.map((w) => w.path), ["/work/acme/.git", "/work/acme/.git"]);
});

test("a refresh reads at most four folders at once, and still reads a folder that comes due while a run is going", async () => {
  const rig = figuresRig();
  rig.hold = true;
  const agents = ["a", "b", "c", "d", "e", "f"].map((name, i) => at(`t${i + 1}`, `/work/${name}`));
  rig.tick(agents);
  await settle();
  assert.equal(rig.inFlight().length, 4);
  const late = at("t7", "/work/g");
  rig.tick([...agents, late]);
  while (rig.held.length) {
    rig.release();
    await settle();
  }
  assert.equal(rig.peak, 4);
  for (const name of ["a", "b", "c", "d", "e", "f", "g"]) assert.ok(rig.list.figures[keyOf(`/work/${name}`)], name);
});

test("the timer runs no git while the window is hidden, and reads the figures while it is visible without focus", async () => {
  const rig = figuresRig();
  live.terminals = [{ address: "t1", state: "live", cwd: "/work/acme" }];
  const ticks = [];
  const context = { timer: { every: (ms, tick) => ticks.push([ms, tick]) }, spawn: (job) => { job(context); }, notify() {} };
  const list = new AgentList(context, true);
  await settle();
  const [, tick] = ticks.find(([ms]) => ms === 1000);
  globalThis.host.window = () => ({ visible: false, active: false });
  tick(context);
  await settle();
  assert.equal(rig.calls.length, 0);
  globalThis.host.window = () => ({ visible: true, active: false });
  tick(context);
  await settle();
  assert.ok(rig.read("/work/acme") > 0);
  assert.deepEqual(list.figures.of(agent()), { ...gitFigures(), project: "acme" });
});

test("a repository change while the window is hidden runs no git, not even for a folder whose agent left meanwhile, and the first tick once the window shows reads the folder still in use", async () => {
  const rig = figuresRig();
  live.terminals = [];
  live.agents = [at("t1", "/work/acme"), at("t2", "/work/acme/src")];
  const ticks = [];
  const context = { timer: { every: (ms, tick) => ticks.push([ms, tick]) }, spawn: (job) => { job(context); }, notify() {} };
  const list = new AgentList(context, true);
  await settle();
  const [, tick] = ticks.find(([ms]) => ms === 1000);
  tick(context);
  await settle();
  assert.equal(rig.watches.length, 1);
  assert.equal(list.figures.of(live.agents[0]).changes, 0);
  const reads = rig.calls.length;
  globalThis.host.window = () => ({ visible: false, active: false });
  live.agents = [live.agents[0]];
  rig.changes["/work/acme"] = 2;
  rig.watches[0].fire();
  await settle();
  tick(context);
  await settle();
  assert.equal(rig.calls.length, reads, "no git while hidden");
  globalThis.host.window = () => ({ visible: true, active: false });
  tick(context);
  await settle();
  assert.equal(rig.calls.length, reads + 2, "one read on the first visible tick");
  assert.equal(rig.read("/work/acme/src"), 2, "the folder whose agent left is not read again");
  assert.equal(list.figures.of(live.agents[0]).changes, 2);
});

test("a figures watcher that fires while the window is hidden runs no git, is armed again as the current watcher, and a later fire with the window visible reads fresh figures", async () => {
  const rig = figuresRig();
  const one = at("t1", "/work/acme");
  rig.tick([one]);
  await settle();
  const reads = rig.calls.length;
  globalThis.host.window = () => ({ visible: false, active: false });
  rig.watches[0].fire();
  await settle();
  assert.equal(rig.calls.length, reads);
  assert.equal(rig.watches.length, 2);
  assert.equal(rig.list.watching.get("/work/acme/.git"), rig.watches[1].watch);
  assert.ok(!rig.watches[1].cancelled);
  globalThis.host.window = () => ({ visible: true, active: false });
  rig.changes["/work/acme"] = 2;
  rig.watches[1].fire();
  await settle();
  assert.ok(rig.calls.length > reads);
  assert.equal(rig.list.figures[keyOf("/work/acme")].changes, 2);
  assert.equal(rig.list.watching.get("/work/acme/.git"), rig.watches[2].watch);
});

const { SpaceList } = await import("../mods/agent-inbox/spaces.js");
const { SidebarMenu } = await import("../mods/agent-inbox/menus.js");

test("the spaces list's repository watcher reads at once while the window is visible, runs no git while it is hidden, and the first tick once the window shows reads the repository", async () => {
  live.spaces = [{ id: "s1", name: "acme-shop", machine: null, folder: "/work/acme", tabs: [{ id: "tab1", index: 1, name: "1" }] }];
  live.panes = [];
  const state = { head: "main", calls: 0 };
  globalThis.host.checking = () => false;
  globalThis.host.machines = () => [];
  globalThis.host.exec = (_command, args) => {
    state.calls++;
    const stdout = args.includes("--show-toplevel") ? "/work/acme\n"
      : args.includes("--git-common-dir") ? "/work/acme/.git\n/work/acme/.git\n"
      : args.includes("symbolic-ref") ? `refs/heads/${state.head}\n` : "0\t0\n";
    return Promise.resolve({ code: 0, stdout, stderr: "" });
  };
  const watches = [];
  globalThis.host.watchFolder = (path) => {
    let fire;
    const watch = Object.assign(new Promise((resolve) => { fire = () => resolve([path]); }), { cancel() {} });
    watches.push({ path, fire });
    return watch;
  };
  const ticks = [];
  const context = { timer: { every: (ms, tick) => ticks.push([ms, tick]) }, spawn: (job) => { job(context); }, notify() {} };
  const list = new SpaceList(context, false);
  await settle();
  const [, tick] = ticks.find(([ms]) => ms === 250);
  tick(context);
  await settle();
  const key = keyOf("/work/acme");
  assert.equal(list.git[key].branch, "main");
  assert.deepEqual(watches.map((w) => w.path), ["/work/acme/.git"]);
  state.head = "fix/login";
  let reads = state.calls;
  watches[0].fire();
  await settle();
  assert.ok(state.calls > reads, "a visible fire reads without waiting for a tick");
  assert.equal(list.git[key].branch, "fix/login");
  assert.equal(watches.length, 2);
  globalThis.host.window = () => ({ visible: false, active: false });
  state.head = "main";
  reads = state.calls;
  watches[1].fire();
  await settle();
  tick(context);
  await settle();
  assert.equal(state.calls, reads, "no git while hidden");
  assert.equal(watches.length, 3);
  assert.equal(list.git[key].branch, "fix/login");
  globalThis.host.window = () => ({ visible: true, active: false });
  tick(context);
  await settle();
  assert.ok(state.calls > reads, "the first visible tick reads the repository");
  assert.equal(list.git[key].branch, "main");
  reads = state.calls;
  tick(context);
  await settle();
  assert.equal(state.calls, reads, "the catch-up reads once");
});

function hiddenSpaces(t) {
  const clock = { now: 1000 };
  t.mock.method(Date, "now", () => clock.now);
  live.spaces = [{ id: "s1", name: "acme-shop", machine: null, folder: "/work/acme", tabs: [{ id: "tab1", index: 1, name: "1" }] }];
  live.panes = [];
  const state = { calls: [], notes: 0 };
  globalThis.host.checking = () => false;
  globalThis.host.machines = () => [];
  globalThis.host.window = () => ({ visible: false, active: false });
  globalThis.host.watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
  globalThis.host.exec = (_command, args, { cwd }) => {
    state.calls.push(cwd);
    const stdout = args.includes("--show-toplevel") ? `${cwd}\n`
      : args.includes("--git-common-dir") ? `${cwd}/.git\n${cwd}/.git\n`
      : args.includes("symbolic-ref") ? `refs/heads/${cwd === "/work/acme" ? "main" : "fix/login"}\n`
      : cwd === "/work/acme" ? "0\t0\n" : "2\t0\n";
    return Promise.resolve({ code: 0, stdout, stderr: "" });
  };
  const ticks = [];
  const context = { timer: { every: (ms, tick) => ticks.push([ms, tick]) }, spawn: (job) => { job(context); }, notify: () => { state.notes++; } };
  const list = new SpaceList(context, false);
  const [, tick] = ticks.find(([ms]) => ms === 250);
  return { clock, state, list, tick: async () => { tick(context); await settle(); } };
}

test("in a hidden window, the spaces list reads a space made after launch once, redraws, and draws it with its branch, and a tick with nothing new runs no git and no redraw", async (t) => {
  const rig = hiddenSpaces(t);
  await rig.tick();
  assert.deepEqual([...new Set(rig.state.calls)], ["/work/acme"], "a folder never read is read while hidden");
  await rig.tick();
  const reads = rig.state.calls.length;
  const notes = rig.state.notes;
  await rig.tick();
  assert.equal(rig.state.calls.length, reads, "nothing new runs no git");
  assert.equal(rig.state.notes, notes, "nothing new draws nothing");
  live.spaces = [...live.spaces, { id: "s2", name: "billing", machine: null, folder: "/work/billing", tabs: [{ id: "tab2", index: 1, name: "1" }] }];
  assert.ok(!paint(false, rig.list, theme, live.spaces).ids.includes("space-s2"), "a new space waits for its details");
  await rig.tick();
  assert.deepEqual(rig.state.calls.slice(reads).filter((cwd, i, all) => all.indexOf(cwd) === i), ["/work/billing"]);
  assert.ok(rig.state.notes > notes, "the read asks for a redraw");
  const { ids, drawn } = paint(false, rig.list, theme, live.spaces);
  assert.ok(ids.includes("space-s2"));
  assert.ok(drawn.some(([, text]) => text === "fix/login"));
  assert.ok(drawn.some(([, text]) => text === "\u21912"));
  const after = rig.state.calls.length;
  const drawnNotes = rig.state.notes;
  await rig.tick();
  assert.equal(rig.state.calls.length, after, "the new space is read once");
  assert.equal(rig.state.notes, drawnNotes, "no redraw once the space shows");
});

test("in a hidden window, a new space with no folder is redrawn each tick until it shows, without a read", async (t) => {
  const rig = hiddenSpaces(t);
  await rig.tick();
  const reads = rig.state.calls.length;
  live.spaces = [...live.spaces, { id: "s2", name: "scratch", machine: null, folder: null, tabs: [{ id: "tab2", index: 1, name: "1" }] }];
  let notes = rig.state.notes;
  await rig.tick();
  assert.equal(rig.state.notes, notes + 1, "a waiting space asks for a redraw");
  assert.ok(!paint(false, rig.list, theme, live.spaces).ids.includes("space-s2"));
  rig.clock.now += 1600;
  notes = rig.state.notes;
  await rig.tick();
  assert.equal(rig.state.notes, notes + 1);
  assert.ok(paint(false, rig.list, theme, live.spaces).ids.includes("space-s2"), "the space shows once its wait is over");
  notes = rig.state.notes;
  await rig.tick();
  assert.equal(rig.state.notes, notes, "no redraw once the space shows");
  assert.equal(rig.state.calls.length, reads, "a space with no folder runs no git");
});

function stalledOrFailed(answer) {
  const tops = [];
  const exec = globalThis.host.exec;
  globalThis.host.exec = (command, args, options) => {
    if (options.cwd !== "/work/billing") return exec(command, args, options);
    if (args.includes("--show-toplevel")) tops.push(options.cwd);
    return answer(args, options.cwd);
  };
  live.spaces = [...live.spaces, { id: "s2", name: "billing", machine: null, folder: "/work/billing", tabs: [{ id: "tab2", index: 1, name: "1" }] }];
  return tops;
}

test("in a hidden window, a new space's read that never returns is not started again on later ticks, and the space shows once its wait is over", async (t) => {
  const rig = hiddenSpaces(t);
  await rig.tick();
  const tops = stalledOrFailed(() => new Promise(() => {}));
  for (let i = 0; i < 4; i++) await rig.tick();
  assert.deepEqual(tops, ["/work/billing"], "the running read is not started again");
  assert.ok(!paint(false, rig.list, theme, live.spaces).ids.includes("space-s2"));
  rig.clock.now += 1600;
  await rig.tick();
  assert.ok(paint(false, rig.list, theme, live.spaces).ids.includes("space-s2"), "the space shows once its wait is over");
  assert.deepEqual(tops, ["/work/billing"]);
});

test("in a hidden window, a new space's slow read is not started again on later ticks, and when it returns the space shows with its branch", async (t) => {
  const rig = hiddenSpaces(t);
  await rig.tick();
  const held = [];
  const tops = stalledOrFailed((args, cwd) => {
    if (args.includes("symbolic-ref")) return Promise.resolve({ code: 0, stdout: "refs/heads/fix/login\n", stderr: "" });
    if (args.includes("rev-list")) return Promise.resolve({ code: 0, stdout: "2\t0\n", stderr: "" });
    const stdout = args.includes("--show-toplevel") ? `${cwd}\n` : `${cwd}/.git\n${cwd}/.git\n`;
    return new Promise((resolve) => held.push(() => resolve({ code: 0, stdout, stderr: "" })));
  });
  for (let i = 0; i < 4; i++) await rig.tick();
  assert.equal(held.length, 2, "the read is held");
  held.forEach((release) => release());
  await settle();
  await rig.tick();
  assert.deepEqual(tops, ["/work/billing"], "the folder is read once");
  const { ids, drawn } = paint(false, rig.list, theme, live.spaces);
  assert.ok(ids.includes("space-s2"));
  assert.ok(drawn.some(([, text]) => text === "fix/login"));
});

test("in a hidden window, a new space's read that fails is not tried again on later ticks, and the space shows", async (t) => {
  const rig = hiddenSpaces(t);
  await rig.tick();
  const tops = stalledOrFailed(() => Promise.resolve({ code: 128, stdout: "", stderr: "fatal: unable to access the folder" }));
  await rig.tick();
  assert.deepEqual(tops, ["/work/billing"]);
  assert.ok(paint(false, rig.list, theme, live.spaces).ids.includes("space-s2"), "a failed read shows the space");
  for (let i = 0; i < 4; i++) await rig.tick();
  assert.deepEqual(tops, ["/work/billing"], "a failed read is not tried again while hidden");
});

const checkouts = {
  main: { top: "/work/acme", dir: "/work/acme/.git", common: "/work/acme/.git" },
  submodule: { top: "/s/sub", dir: "/s/.git/modules/sub", common: "/s/.git/modules/sub" },
  separate: { top: "/work/app", dir: "/store/app.git", common: "/store/app.git" },
  worktree: { top: "/work/acme-x", dir: "/work/acme/.git/worktrees/x", common: "/work/acme/.git" },
};
const gitFor = ({ top, dir, common }) => (_command, args) => Promise.resolve({ code: 0, stderr: "",
  stdout: args.includes("--show-toplevel") ? `${top}\n`
    : args.includes("--git-common-dir") ? `${dir}\n${common}\n`
    : args.includes("symbolic-ref") ? "refs/heads/main\n" : "0\t0\n" });
const linkedIn = { main: false, submodule: false, separate: false, worktree: true };

for (const [kind, checkout] of Object.entries(checkouts)) {
  test(`the spaces list counts a ${kind} checkout as ${linkedIn[kind] ? "a linked worktree" : "a main checkout"}`, async () => {
    live.spaces = [{ id: "s1", name: "acme-shop", machine: null, folder: checkout.top, tabs: [{ id: "tab1", index: 1, name: "1" }] }];
    live.panes = [];
    globalThis.host.checking = () => false;
    globalThis.host.machines = () => [];
    globalThis.host.watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
    globalThis.host.exec = gitFor(checkout);
    const context = { timer: { every() {} }, spawn: (job) => { job(context); }, notify() {} };
    const list = new SpaceList(context, false);
    const key = keyOf(checkout.top);
    await list.check(key, context);
    assert.equal(list.git[key].linked, linkedIn[kind]);
    assert.equal(list.git[key].repo, JSON.stringify([null, checkout.common]));
  });

  test(`the space menu counts a ${kind} checkout as ${linkedIn[kind] ? "a linked worktree" : "a main checkout"}`, async () => {
    live.spaces = [{ id: "s1", name: "acme-shop", machine: null, folder: checkout.top, tabs: [{ id: "tab1", index: 1, name: "1" }] }];
    live.panes = [];
    globalThis.host.exec = gitFor(checkout);
    const cx = { focus_handle: () => ({ focus() {} }), spawn: (job) => job(cx), notify() {} };
    const menu = new SidebarMenu({ menu: "space", space: "s1" }, cx);
    await settle();
    assert.equal(menu.git, linkedIn[kind] ? "linked" : "main");
  });
}

test("the spaces list reads a checkout as unsure, with no details, when git answers without both the git dir and the common dir", async () => {
  live.spaces = [{ id: "s1", name: "acme-shop", machine: null, folder: "/work/acme", tabs: [{ id: "tab1", index: 1, name: "1" }] }];
  live.panes = [];
  globalThis.host.checking = () => false;
  globalThis.host.machines = () => [];
  globalThis.host.watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
  globalThis.host.exec = (_command, args) => Promise.resolve({ code: 0, stderr: "",
    stdout: args.includes("--show-toplevel") ? "/work/acme\n" : args.includes("--git-common-dir") ? "/work/acme/.git\n" : "0\t0\n" });
  const context = { timer: { every() {} }, spawn: (job) => { job(context); }, notify() {} };
  const list = new SpaceList(context, false);
  const key = keyOf("/work/acme");
  await list.check(key, context);
  assert.equal(list.git[key], null);
  assert.ok(list.unsure.has(key));
});

test("the space menu offers no worktree commands when git answers without both the git dir and the common dir", async () => {
  live.spaces = [{ id: "s1", name: "acme-shop", machine: null, folder: "/work/acme", tabs: [{ id: "tab1", index: 1, name: "1" }] }];
  live.panes = [];
  globalThis.host.exec = (_command, args) => Promise.resolve({ code: 0, stderr: "",
    stdout: args.includes("--show-toplevel") ? "/work/acme\n" : "/work/acme/.git\n" });
  const cx = { focus_handle: () => ({ focus() {} }), spawn: (job) => job(cx), notify() {} };
  const menu = new SidebarMenu({ menu: "space", space: "s1" }, cx);
  await settle();
  assert.equal(menu.git, undefined);
});

function carded(figures) {
  const list = newList();
  list.figures = { of: (a) => figures[a.address] ?? null };
  return paint(false, list);
}
const tipOf = (tips, id) => tips.filter(([at]) => at === id).map(([, text]) => text);
const hasTip = (tips, id) => {
  const tip = tipOf(tips, id);
  assert.equal(tip.length, 1, id);
  assert.equal(typeof tip[0], "string", id);
  assert.ok(tip[0].length > 0, id);
};
const headLine = () => rowTexts(carded({}).log, "t1");

test("each card, a terminal agent's and a chat's, draws its head line and then a line with the project, the branch and the counts from the figures store that are above zero", () => {
  const { log, tips, icons, ids } = carded({
    t1: gitFigures({ project: "acme-shop", branch: "fix/login", changes: 3, unpushed: 2 }),
    t9: gitFigures({ project: "billing", branch: "main", changes: 0, unpushed: 0 }),
  });
  const head = headLine();
  assert.ok(head.length > 0);
  assert.deepEqual(rowTexts(log, "t1").slice(0, head.length + 2), [...head, "acme-shop", "fix/login"]);
  assert.deepEqual(rowTexts(log, "t9").slice(-2), ["billing", "main"]);
  assert.deepEqual(rowTexts(log, "t9")[0], "Fix the checkout test");
  for (const id of ["branch-t1", "uncommitted-t1", "unpushed-t1", "branch-t9"]) hasTip(tips, id);
  for (const id of ["upstream-t1", "upstream-t9", "uncommitted-t9", "unpushed-t9"]) assert.ok(!ids.includes(id), id);
  for (const icon of ["git-branch", "pencil", "arrow-up"]) {
    assert.ok(icons.includes(`mods/agent-inbox/${icon}.svg`), icon);
    assert.ok(readFileSync(new URL(`../mods/agent-inbox/${icon}.svg`, import.meta.url), "utf8").startsWith("<svg"), icon);
  }
});

test("a card draws the uncommitted figure only while it has uncommitted changes, and the unpushed figure only while it has unpushed commits", () => {
  const changed = carded({ t1: gitFigures({ changes: 1, unpushed: 0 }) });
  assert.ok(changed.ids.includes("uncommitted-t1"));
  assert.ok(!changed.ids.includes("unpushed-t1"));
  assert.ok(!changed.icons.includes("mods/agent-inbox/arrow-up.svg"));
  const ahead = carded({ t1: gitFigures({ changes: 0, unpushed: 1 }) });
  assert.ok(!ahead.ids.includes("uncommitted-t1"));
  assert.ok(ahead.ids.includes("unpushed-t1"));
  assert.ok(!ahead.icons.includes("mods/agent-inbox/pencil.svg"));
  const clean = carded({ t1: gitFigures({ changes: 0, unpushed: 0 }) });
  for (const id of ["uncommitted-t1", "unpushed-t1", "upstream-t1"]) assert.ok(!clean.ids.includes(id), id);
  assert.ok(clean.ids.includes("branch-t1"));
});

test("a card on a branch with no upstream draws the no upstream mark with one tooltip in place of the unpushed figure, also with no uncommitted changes", () => {
  for (const changes of [1, 0]) {
    const { tips, ids, drawn } = carded({ t1: gitFigures({ changes, upstream: false, unpushed: null }) });
    assert.ok(!ids.includes("unpushed-t1"), String(changes));
    assert.ok(ids.includes("upstream-t1"), String(changes));
    assert.equal(textsOf(drawn, "upstream-t1").length, 1);
    assert.equal(ids.includes("uncommitted-t1"), changes > 0);
    for (const id of ["branch-t1", "upstream-t1", ...(changes ? ["uncommitted-t1"] : [])]) hasTip(tips, id);
  }
});

test("a card on a detached HEAD draws the branch element with one tooltip, and its mark and tooltip differ from a card on a branch", () => {
  const detached = carded({ t1: gitFigures({ branch: null, detached: true }) });
  const onBranch = carded({ t1: gitFigures() });
  hasTip(detached.tips, "branch-t1");
  assert.notEqual(tipOf(detached.tips, "branch-t1")[0], tipOf(onBranch.tips, "branch-t1")[0]);
  const [project, mark] = rowTexts(detached.log, "t1").slice(-2);
  const [sameProject, name] = rowTexts(onBranch.log, "t1").slice(-2);
  assert.equal(project, sameProject);
  assert.ok(mark);
  assert.notEqual(mark, name);
});

test("a card for an agent outside git shows its folder's name and no branch or counts", () => {
  const { log, ids } = carded({ t1: { project: "notes", git: false, branch: null, detached: false, changes: null, upstream: null, unpushed: null } });
  assert.deepEqual(rowTexts(log, "t1"), [...headLine(), "notes"]);
  for (const id of ["branch-t1", "uncommitted-t1", "unpushed-t1"]) assert.ok(!ids.includes(id), id);
});

test("a card with no figures yet keeps its head line and draws no project, branch or count", () => {
  const { log, ids } = carded({});
  assert.match(rowTexts(log, "t1")[0], /acme-shop/);
  for (const id of ["branch-t1", "uncommitted-t1", "unpushed-t1"]) assert.ok(!ids.includes(id), id);
});

const textsIn = (node) => typeof node === "string" ? [node] : (node?.children ?? []).flatMap(textsIn);
const cardLines = (nodes, address) => nodes.get(`agent-${address}`).children[0].children.map(textsIn);
const holds = (node, id) => node?.id === id || (node?.children ?? []).some((child) => holds(child, id));
const cardLine = (nodes, address, at) => nodes.get(`agent-${address}`).children[0].children[at];

test("line 1 of a card holds only its title and elapsed time, with no agent icon, place or machine, and a remote agent's machine leads line 2 before the project", () => {
  live.store[HOSTED_KEY] = {};
  live.agents = [agent({ title: "fix login" }), agent({ address: "devbox/t4", pane: "p4", title: "ship api" })];
  live.panes = [termPane(), termPane({ pane: "p4", terminal: "devbox/t4" })];
  live.terminals = [];
  const { nodes, icons, ids, tips } = carded({ t1: gitFigures(), "devbox/t4": gitFigures({ project: "api" }) });
  for (const [address, title] of [["t1", "fix login"], ["devbox/t4", "ship api"]]) {
    const [head] = cardLines(nodes, address);
    assert.equal(head[0], title, address);
    assert.equal(head.length, 2, `${address}: the title and the elapsed time`);
    assert.ok(tips.find(([id]) => id === `agent-${address}`)[1].includes("acme-shop · 1"), address);
  }
  assert.deepEqual(cardLines(nodes, "devbox/t4")[1].slice(0, 2), ["devbox", "api"]);
  hasTip(tips, "machine-devbox/t4");
  assert.ok(!ids.includes("machine-t1"));
  assert.ok(!icons.includes(claude.icon));
});

test("a remote agent with no figures yet still shows its machine on line 2", () => {
  live.store[HOSTED_KEY] = {};
  live.agents = [agent({ address: "devbox/t4", pane: "p4", title: "ship api" })];
  live.panes = [termPane({ pane: "p4", terminal: "devbox/t4" })];
  live.terminals = [];
  const { nodes } = carded({});
  assert.deepEqual(cardLines(nodes, "devbox/t4")[1], ["devbox"]);
});

test("line 2 groups the count figures and the no upstream mark apart from the project and branch, after them", () => {
  const { nodes } = carded({ t1: gitFigures({ changes: 1, unpushed: 1, upstream: false }) });
  const groups = cardLine(nodes, "t1", 1).children;
  const groupOf = (id) => groups.findIndex((group) => holds(group, id));
  const branch = groupOf("branch-t1");
  const counts = ["uncommitted-t1", "unpushed-t1", "upstream-t1"].map(groupOf);
  assert.ok(branch >= 0);
  assert.ok(textsIn(groups[branch]).includes("acme-shop"));
  assert.ok(counts.every((at) => at === counts[0]), String(counts));
  assert.ok(counts[0] > branch);
});

test("line 1 draws the helper fold control only for an agent with helpers, and on hover the pin takes the elapsed time's place", () => {
  live.store[HOSTED_KEY] = {};
  live.agents = [agent(), agent({ address: "t2", pane: "p2" })];
  live.panes = [termPane(), termPane({ pane: "p2", terminal: "t2" })];
  live.terminals = [{ address: "t3", parent: "t1", state: "live", status: "working", name: "scout" }];
  const list = newList();
  const plain = paint(false, list);
  assert.ok(plain.ids.includes("helper-fold-t1"));
  assert.ok(plain.ids.includes("helper-t1-t3"));
  assert.ok(!plain.ids.includes("helper-fold-t2"));
  const [rest] = cardLines(plain.nodes, "t2");
  list.hovered = "t2";
  const over = paint(false, list);
  assert.ok(over.ids.includes("pin-t2"));
  assert.deepEqual(cardLines(over.nodes, "t2")[0], rest.slice(0, 1));
});

test("an agent's helper fold control sits on line 1 and not line 2, and on hover line 1 holds the pin and the fold with the title as its only text", () => {
  live.store[HOSTED_KEY] = {};
  live.agents = [agent({ title: "fix login" })];
  live.panes = [termPane()];
  live.terminals = [{ address: "t3", parent: "t1", state: "live", status: "working", name: "scout" }];
  const list = newList();
  list.figures = { of: () => gitFigures() };
  const plain = paint(false, list);
  assert.ok(plain.ids.includes("helper-t1-t3"));
  assert.ok(holds(cardLine(plain.nodes, "t1", 0), "helper-fold-t1"));
  assert.ok(holds(cardLine(plain.nodes, "t1", 1), "branch-t1"));
  assert.ok(!holds(cardLine(plain.nodes, "t1", 1), "helper-fold-t1"));
  list.hovered = "t1";
  const over = paint(false, list);
  const [head, figures] = [0, 1].map((at) => cardLine(over.nodes, "t1", at));
  for (const id of ["pin-t1", "helper-fold-t1"]) {
    assert.ok(holds(head, id), id);
    assert.ok(!holds(figures, id), id);
  }
  assert.deepEqual(textsIn(head), ["fix login"]);
});

test("the folded rail draws no figures, even when the store holds them", () => {
  const list = newList();
  list.figures = { of: () => gitFigures({ changes: 3, unpushed: 2 }) };
  const { ids, drawn, icons } = paint(true, list);
  assert.ok(!ids.some((id) => /^(branch|uncommitted|unpushed)-/.test(id)));
  assert.ok(!drawn.some(([, text]) => text === "main" || /upstream/i.test(text)));
  assert.ok(!icons.some((icon) => icon.startsWith("mods/agent-inbox/") && icon !== "mods/agent-inbox/message-square.svg"));
});

test("each status has a mark shape of its own, so color is never its only signal, and an Ended row gets a dash in the source-list style only", () => {
  const states = ["blocked", "done", "working", "idle", "ended"];
  const flat = states.map((s) => statusShape(s, true));
  assert.deepEqual(flat, ["badge", "dot", "spinner", "ring", "dash"]);
  assert.equal(new Set(flat).size, states.length, "no two states share a shape");
  assert.deepEqual(states.map((s) => statusShape(s)), ["badge", "dot", "spinner", "ring", null], "the card style keeps today's marks");
  for (const status of ["unknown", null, undefined, "error"]) assert.equal(statusShape(status, true), null, String(status));
});

test("a drawn Ended row carries its mark in the source-list style and an empty mark slot in the card style, in the full list and on the rail", () => {
  const list = newList();
  endChat(list);
  const markOf = (nodes, rail) => {
    const row = nodes.get(`agent-${ENDED}`);
    return rail ? row.children.at(-1) : row.children[0].children[0].children.at(-1);
  };
  for (const rail of [false, true]) {
    assert.equal(markOf(paint(rail, list, theme, { flat: true }).nodes, rail).children.length, 1, `source list, rail ${rail}`);
    assert.equal(markOf(paint(rail, list).nodes, rail).children.length, 0, `cards, rail ${rail}`);
  }
});

test("in the source-list style a resting, a hovered and a focused agent row each look different, and a focused row keeps its look under the pointer", () => {
  live.agents = [agent(), agent({ address: "t2", pane: "p2", tab: "tab2", tab_index: 2, tab_name: "api", seq: 2, focused: true })];
  const { nodes } = paint(false, newList(), theme, { flat: true });
  const fills = (node) => node.calls.filter(([k]) => k === "bg").map(([, color]) => color);
  const hoverFills = (node) => node.calls.filter(([k]) => k === "hover").map(([, declare]) => {
    const seen = [];
    const style = new Proxy({}, { get: (_t, k) => (...args) => { if (k === "bg") seen.push(args[0]); return style; } });
    declare(style);
    return seen;
  });
  const resting = nodes.get("agent-t1");
  const focusedRow = nodes.get("agent-t2");
  assert.deepEqual(hoverFills(resting).map((s) => s.length), [1], "a resting row draws one hover fill");
  const [rest] = fills(resting);
  const [[hover]] = hoverFills(resting);
  const [focus] = fills(focusedRow);
  assert.equal(fills(focusedRow).length, 1, "a focused row draws one fill");
  assert.equal(new Set([rest, hover, focus]).size, 3, `resting ${rest}, hovered ${hover} and focused ${focus} differ`);
  assert.deepEqual(hoverFills(focusedRow), [], "a focused row keeps its fill under the pointer");
});

test("on an empty list every key goes on to Herdr, nothing throws and the cursor stays unset", () => {
  live.agents = [];
  live.terminals = [];
  live.panes = [];
  live.store[HOSTED_KEY] = {};
  const list = newList();
  paint(false, list, theme, { keyboard: true });
  assert.deepEqual(list.controls(), []);
  for (const [key, modifiers] of [["up"], ["down"], ["left"], ["right"], ["tab"], ["tab", { shift: true }], ["enter"], ["space"]]) {
    assert.equal(press(list, key, modifiers), false, `${key} ${JSON.stringify(modifiers ?? {})}`);
    assert.equal(list.at, null, key);
  }
  assert.deepEqual(live.commands, []);
});

const focusCx = () => ({ timer: { every() {} }, spawn() {}, focus_handle: () => ({ is_focused: () => false, focus() {} }) });

test("the style prop turns the source-list style on only for \"source-list\", and the agents block hands it to its rows and its heading", () => {
  assert.equal(sourceList({ part: "agents", style: "source-list" }), true);
  for (const options of [{ part: "agents" }, { style: "cards" }, { style: "Source-List" }, { style: ["source-list"] }, {}, null, undefined]) {
    assert.equal(sourceList(options), false, JSON.stringify(options));
  }
  for (const [style, flat] of [["source-list", true], [undefined, false], ["glass", false]]) {
    globalThis.host.props = () => ({ part: "agents", style });
    globalThis.host.checking = () => true;
    const side = new SheetSide();
    side.init({}, focusCx());
    assert.equal(side.flat, flat, String(style));
    const seen = [];
    const rows = side.agents.rows.bind(side.agents);
    side.agents.rows = (t, rail, options) => { seen.push(options.flat); return rows(t, rail, options); };
    paint();
    side.agentList(theme, false);
    assert.deepEqual(seen, [flat], String(style));
  }
});

const press = (list, key, modifiers = {}, context = cx) => list.key({ key, modifiers }, context);
const NEW_CHAT_LINE = () => [{ id: "agent-inbox-new-chat", controls: [{ id: "agent-inbox-new-chat", act: () => live.commands.push(["new chat"]) }] }];

function keyboardList() {
  live.terminals.push({ address: "t3", parent: "t1", state: "live", status: "working", name: "scout" });
  const list = newList();
  paint(false, list, theme, { keyboard: true, lead: NEW_CHAT_LINE() });
  list.resolve();
  live.commands = [];
  return list;
}

function walk(list, key, modifiers) {
  const ids = [list.at.id];
  while (ids.length < 50 && press(list, key, modifiers)) ids.push(list.at.id);
  return ids;
}

test("the keyboard starts on the first agent row, Tab and Shift-Tab reach every control in order, and past either end Tab is left to Herdr", () => {
  const list = keyboardList();
  assert.equal(list.at.id, "agent-t1");
  assert.deepEqual(walk(list, "tab"), ["agent-t1", "helper-fold-t1", "pin-t1", "helper-t1-t3", "agent-t9", "pin-t9"]);
  assert.deepEqual(walk(list, "tab", { shift: true }), ["pin-t9", "agent-t9", "helper-t1-t3", "pin-t1", "helper-fold-t1", "agent-t1", "agent-section-status-working", "agent-inbox-new-chat"]);
});

test("Down and Up move a line at a time onto its first control and stop at the ends, and Right and Left stay inside the line", () => {
  const list = keyboardList();
  assert.equal(list.at.id, "agent-t1");
  const moves = [["down", "helper-t1-t3"], ["down", "agent-t9"], ["down", "agent-t9"], ["right", "pin-t9"], ["right", "pin-t9"], ["up", "helper-t1-t3"],
    ["up", "agent-t1"], ["right", "helper-fold-t1"], ["right", "pin-t1"], ["right", "pin-t1"], ["left", "helper-fold-t1"], ["up", "agent-section-status-working"],
    ["up", "agent-inbox-new-chat"], ["up", "agent-inbox-new-chat"], ["left", "agent-inbox-new-chat"]];
  for (const [key, id] of moves) {
    assert.equal(press(list, key), true, key);
    assert.equal(list.at.id, id, `${key} to ${id}`);
  }
});

test("a key with Cmd, Ctrl, Alt or Fn, or a key the list does not use, moves nothing and goes on to Herdr", () => {
  const list = keyboardList();
  for (const modifiers of [{ platform: true }, { control: true }, { alt: true }, { function: true }]) {
    for (const key of ["down", "enter", "tab"]) assert.equal(press(list, key, modifiers), false, `${JSON.stringify(modifiers)} ${key}`);
  }
  for (const key of ["x", "escape", "home"]) assert.equal(press(list, key), false, key);
  assert.equal(list.at.id, "agent-t1");
  assert.deepEqual(live.commands, []);
});

test("Enter and Space run what a click runs: focus the agent, peek a helper, fold a section, fold helpers and open New chat", () => {
  const list = keyboardList();
  assert.equal(press(list, "enter"), true);
  press(list, "down");
  press(list, "space");
  assert.deepEqual(live.commands, [["pane.focus", { pane: "p1" }], ["terminal.peek", { terminal: "t3" }]]);
  live.commands = [];
  press(list, "up");
  press(list, "right");
  press(list, "enter");
  assert.ok(!paint(false, list, theme, { keyboard: true }).ids.includes("helper-t1-t3"), "Enter on the fold hides the helpers");
  press(list, "up");
  press(list, "enter");
  assert.ok(!paint(false, list, theme, { keyboard: true }).ids.includes("agent-t1"), "Enter on the section heading folds it");
  press(list, "enter");
  assert.ok(paint(false, list, theme, { keyboard: true, lead: NEW_CHAT_LINE() }).ids.includes("agent-t1"), "and opens it again");
  press(list, "up");
  press(list, "enter");
  assert.deepEqual(live.commands, [["new chat"]]);
});

test("Enter on the pin pins the agent as a click does", async () => {
  const list = keyboardList();
  const calls = [];
  globalThis.host.hc = async (args) => { calls.push(args); return { code: 0 }; };
  const pending = [];
  const context = { notify() {}, stop_propagation() {}, timer: { after() {} }, spawn: (job) => pending.push(job(context)) };
  press(list, "right");
  press(list, "right");
  assert.equal(list.at.id, "pin-t1");
  press(list, "enter", {}, context);
  await Promise.all(pending);
  assert.deepEqual(calls, [["label", "t1", "herdr.pinned=1"]]);
});

test("the cursor's row shows its hover buttons and the cursor's control carries the focus ring, only while the keyboard is in the list", () => {
  const list = keyboardList();
  press(list, "down");
  press(list, "down");
  assert.ok(paint(false, list, theme, { keyboard: true }).ids.includes("pin-t9"), "the cursor's row shows its pin");
  assert.ok(!paint(false, list, theme, { keyboard: true }).ids.includes("pin-t1"), "another row does not");
  assert.equal(list.ringed("agent-t9"), true);
  assert.equal(list.ringed("agent-t1"), false);
  const away = paint(false, list, theme, { keyboard: false });
  assert.ok(!away.ids.includes("pin-t9"), "with the keyboard elsewhere, the row is as it was");
  assert.equal(list.ringed("agent-t9"), false, "and no ring shows");
});

test("when the cursor's control goes, the cursor takes the control now in its place", () => {
  const list = keyboardList();
  press(list, "down");
  press(list, "down");
  assert.equal(list.at.id, "agent-t9");
  live.terminals = live.terminals.filter((k) => k.address !== "t9");
  live.panes = [termPane()];
  paint(false, list, theme, { keyboard: true, lead: NEW_CHAT_LINE() });
  assert.ok(list.controls().some((c) => c.id === list.at.id), list.at.id);
  assert.equal(list.ringed(list.at.id), true);
});

test("an Ended row's Resume, Close and Close space are reached with Right, and Enter runs each as a click does", () => {
  quietSpaces();
  live.terminals = [host()];
  const list = newList();
  paint(false, list);
  live.terminals = [];
  paint(false, list, theme, { keyboard: true });
  list.resolve();
  live.commands = [];
  assert.equal(list.at.id, `agent-${ENDED}`);
  const reached = [1, 2, 3, 4].map(() => (press(list, "right"), list.at.id));
  assert.deepEqual(reached, [`resume-${ENDED}`, `close-${ENDED}`, `close-space-${ENDED}`, `close-space-${ENDED}`]);
  for (const key of ["left", "left"]) press(list, key);
  press(list, "enter");
  press(list, "right");
  press(list, "enter");
  press(list, "right");
  press(list, "enter");
  assert.deepEqual(live.commands, [["agent-chat.resume", undefined], ["pane.focus", { pane: "chat1" }], ["tab.close", { id: "tab1" }], ["space.close", { id: "s1" }]]);
});

test("the Idle spaces heading, Close all, each idle space and its Close are reached by keyboard, and Enter runs each as a click does", (t) => {
  const clock = idleSetup(t);
  const list = newList();
  list.idleSpacesOpen = true;
  paint(false, list);
  clock.now += DEFAULT_IDLE_MINUTES * MINUTE;
  paint(false, list, theme, { keyboard: true });
  list.resolve();
  live.commands = [];
  assert.equal(list.at.id, IDLE_HEADING, "with no agent row, the cursor starts on the first control");
  assert.deepEqual(walk(list, "tab"), [IDLE_HEADING, "close-idle-spaces", "idle-space-s2", "close-idle-s2"]);
  press(list, "enter");
  press(list, "left");
  press(list, "enter");
  assert.deepEqual(live.commands, [["space.close", { id: "s2" }], ["space.select", { id: "s2" }]]);
  live.commands = [];
  for (const key of ["up", "right"]) press(list, key);
  assert.equal(list.at.id, "close-idle-spaces");
  press(list, "enter");
  assert.deepEqual(live.commands, [["space.close", { id: "s2" }]]);
  press(list, "left");
  press(list, "enter");
  assert.equal(list.idleSpacesOpen, false, "Enter on the heading folds it");
});

test("on the rail each agent and the expand control are reached by keyboard, and Enter on the expand control opens the sidebar", async () => {
  const { side } = await chatSide(installed);
  live.store.layout = "mine";
  globalThis.host.layout = () => ({ id: "root", children: [{ id: "sidebar", size: { px: 44 } }] });
  globalThis.host.window = () => ({ visible: true, platform: "linux" });
  globalThis.host.layoutOptions = () => ({});
  paint();
  side.agentList(theme, true);
  side.agents.resolve();
  assert.equal(side.agents.at.id, "agent-t1");
  assert.deepEqual(side.agents.controls().map((c) => c.id), ["agent-inbox-new-chat", "agent-t1", "agent-t9", "sheet-agents-expand"]);
  for (const key of ["down", "down"]) press(side.agents, key);
  live.commands = [];
  press(side.agents, "enter");
  assert.deepEqual(live.commands, [["layout.resize", { id: "sidebar", px: 268 }]]);
});

test("Herdr's focus command puts the keyboard on the agents list with the cursor on the first agent, and the list stops only the keys it uses", async () => {
  globalThis.host.props = () => ({ part: "agents" });
  globalThis.host.checking = () => false;
  let sent = false;
  globalThis.host.nextCommand = () => sent ? new Promise(() => {}) : (sent = true, Promise.resolve("focus"));
  const jobs = [];
  let focused = false;
  const context = { notified: 0, stopped: 0, notify() { context.notified += 1; }, stop_propagation() { context.stopped += 1; }, timer: { every() {}, after() {} },
    spawn: (job) => jobs.push(job), focus_handle: () => ({ is_focused: () => focused, focus() { focused = true; } }) };
  const side = new SheetSide();
  side.init({}, context);
  paint();
  side.agentList(theme, false);
  jobs.at(-1)(context);
  await new Promise((r) => setImmediate(r));
  assert.equal(focused, true);
  assert.equal(side.agents.at.id, "agent-t1");
  assert.equal(context.notified, 1);
  paint();
  side.agentList(theme, false);
  assert.equal(side.agents.ringed("agent-t1"), true, "the ring shows on the first agent");
  assert.ok(globalThis.ids.includes("pin-t1"), "the cursor's row shows its hover buttons");
  focused = false;
  paint();
  side.agentList(theme, false);
  assert.equal(side.agents.ringed("agent-t1"), false, "once the keyboard leaves, the ring goes");
  assert.ok(!globalThis.ids.includes("pin-t1"), "and so do the hover buttons");
  focused = true;
  side.agentKey({ key: "down", modifiers: {} }, context);
  assert.deepEqual([context.stopped, context.notified], [1, 2]);
  side.agentKey({ key: "down", modifiers: { platform: true } }, context);
  assert.deepEqual([context.stopped, context.notified], [1, 2], "Cmd-Down goes on to Herdr");
});

function focusSide() {
  globalThis.host.props = () => ({ part: "agents" });
  globalThis.host.checking = () => false;
  let wake = null;
  globalThis.host.nextCommand = () => new Promise((r) => { wake = r; });
  const jobs = [];
  const timers = [];
  const state = { focused: false };
  const context = { notified: 0, notify() { context.notified += 1; }, stop_propagation() {},
    timer: { after() {}, every: (ms, tick) => { const task = { ms, tick, cancelled: false, cancel() { task.cancelled = true; } }; timers.push(task); return task; } },
    spawn: (job) => jobs.push(job), focus_handle: () => ({ is_focused: () => state.focused, focus() { state.focused = true; } }) };
  const side = new SheetSide();
  side.init({}, context);
  const own = timers.length;
  const draw = () => { const drawn = paint(); side.agentList(theme, false); return drawn; };
  draw();
  jobs.at(-1)(context);
  const send = async (command) => { wake(command); await new Promise((r) => setImmediate(r)); };
  return { side, context, state, draw, send, watches: () => timers.slice(own) };
}

test("when the keyboard leaves the agents list, the ring goes at once with no other redraw, and comes back on the cursor's control when the keyboard returns", async () => {
  const { side, context, state, draw, send, watches } = focusSide();
  await send("focus");
  assert.equal(watches().length, 1, "taking the keyboard starts one focus watch");
  draw();
  side.agentKey({ key: "down", modifiers: {} }, context);
  draw();
  const at = side.agents.at.id;
  assert.notEqual(at, "agent-t1", "the cursor moved off the first agent");
  assert.equal(side.agents.ringed(at), true);
  const [watch] = watches();
  const before = context.notified;
  watch.tick(context);
  assert.equal(context.notified, before, "while the keyboard stays, the watch redraws nothing");
  assert.equal(watch.cancelled, false);
  state.focused = false;
  watch.tick(context);
  assert.equal(context.notified, before + 1, "the keyboard leaving redraws the list");
  assert.equal(watch.cancelled, true, "and ends the watch");
  draw();
  assert.equal(side.agents.ringed(at), false, "with the keyboard gone, no ring shows");
  await send("focus");
  assert.equal(watches().length, 2, "the keyboard coming back starts a new watch");
  assert.equal(watches()[1].cancelled, false);
  draw();
  assert.equal(side.agents.at.id, at, "the cursor stays where it was");
  assert.equal(side.agents.ringed(at), true, "and the ring shows on it again");
});

test("a click or a key in the agents list starts the focus watch, one at a time, and a keyboard taken by a click draws the ring at the next tick", () => {
  const { side, context, state, draw, watches } = focusSide();
  const press = draw().nodes.get("sheet-agents-list").calls.find(([k, button]) => k === "on_mouse_down" && button === "left")[2];
  press({}, context);
  assert.equal(watches().length, 1, "a click starts a watch");
  press({}, context);
  side.agentKey({ key: "down", modifiers: {} }, context);
  assert.equal(watches().length, 1, "and no second one while it runs");
  state.focused = true;
  const before = context.notified;
  watches()[0].tick(context);
  assert.equal(context.notified, before + 1, "the keyboard arriving with no ring drawn redraws the list");
  draw();
  assert.equal(side.agents.ringed(side.agents.at.id), true);
  state.focused = false;
  watches()[0].tick(context);
  assert.equal(watches()[0].cancelled, true);
  side.agentKey({ key: "down", modifiers: {} }, context);
  assert.equal(watches().length, 2, "a key starts a new watch once the old one ended");
});

test("a click in the agents list that never takes the keyboard ends its watch at the first tick with no redraw, and the next click or key starts a fresh one", () => {
  const { context, draw, watches, side } = focusSide();
  const press = draw().nodes.get("sheet-agents-list").calls.find(([k, button]) => k === "on_mouse_down" && button === "left")[2];
  press({}, context);
  assert.equal(watches().length, 1);
  const before = context.notified;
  watches()[0].tick(context);
  assert.equal(context.notified, before, "no ring was drawn and the keyboard never came, so nothing redraws");
  assert.equal(watches()[0].cancelled, true, "and the watch ends");
  press({}, context);
  assert.equal(watches().length, 2, "a new click starts a fresh watch");
  watches()[1].tick(context);
  assert.equal(watches()[1].cancelled, true);
  side.agentKey({ key: "down", modifiers: {} }, context);
  assert.equal(watches().length, 3, "and so does a key");
});

test("the agents block hands its rows the theme's surface as their background when the theme's background is translucent, and the theme's own background when it is opaque", () => {
  for (const [background, ground] of [["#0a0b0c00", "#0a0b0d"], ["#0a0b0c80", "#0a0b0d"], ["#0a0b0c", "#0a0b0c"], ["#0a0b0cff", "#0a0b0cff"]]) {
    Object.assign(globalThis.host, {
      props: () => ({ part: "agents" }),
      checking: () => true,
      layout: () => ({ id: "root", type: "row", children: [] }),
      theme: () => ({ background, surface: "#0a0b0d", border: "border" }),
    });
    const side = new SheetSide();
    side.init({}, focusCx());
    const seen = [];
    side.agentList = (t) => { seen.push(t.background); return null; };
    side.render();
    assert.deepEqual(seen, [ground], background);
  }
});
