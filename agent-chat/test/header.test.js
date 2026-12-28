import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAIMS_KEY, LEASE_MS, MARKS, MINE_KEY, PUBLISHERS, RENEW_MS, TERMINAL, clickKey, controlsKey, createHeader, glassHeader, shown } from "../mods/agent-chat/header.js";
import { HOSTED_KEY, SESSION_LABEL, SEEN_LABEL, SWITCH_KEY, TAKEOVER_KEY, TAKING_KEY, withTaking } from "../mods/agent-chat/pair.js";
import { withSwitch as paneWithSwitch } from "../mods/agent-chat-pane/pair.js";

const SESSION = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const TOKEN = "0b7e7a52-3c1d-4f0e-8a6b-2d9c4e1f5a37";
const GLASS = { children: [{ type: "tabs", content: { pane: { header: { content: { mod: "glass" }, height: 32 } } } }] };
const MINE = { children: [{ type: "tabs", content: { pane: { header: { content: { mod: "agent-chat-pane" } } } } }] };
const term = (extra = {}) => ({ pane: "p1", terminal: "t1", tab: "tab1", cwd: "/work", zoomed: false, ...extra });
const chat = (extra = {}) => ({ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", zoomed: false, ...extra });
const host = (extra = {}) => ({ address: "t9", state: "live", labels: { [SESSION_LABEL]: SESSION }, status: "idle", turn: 0, ...extra });
const drawable = (control) => {
  assert.ok(typeof control.id === "string" && control.id !== "", "a control has an id");
  assert.ok(typeof control.icon === "string" || typeof control.label === "string", `${control.id} has an icon or a label`);
  if (typeof control.label !== "string") assert.ok(typeof control.tooltip === "string" && control.tooltip !== "", `icon-only ${control.id} has a tooltip`);
  if ("tone" in control) assert.ok(["working", "blocked", "done"].includes(control.tone), `${control.id} has a contract tone`);
};
const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)); };

function world({ panes = [term()], terminals = [], store = {}, tabs = [{ id: "tab1", active: true }, { id: "tab2", active: false }], visible = true, tree = GLASS } = {}) {
  const w = { at: 1_000_000, panes, terminals, store, tabs, visible, tree, writes: [], runs: [], splits: [], notes: [], swapFails: null };
  w.io = {
    panes: () => w.panes.map((p) => ({ ...p })),
    terminals: () => w.terminals.map((t) => ({ ...t })),
    spaces: () => [{ id: "s1", active: true, machine: null, tabs: w.tabs }, { id: "s2", active: false, machine: null, tabs: [{ id: "tab9", active: true }] }],
    window: () => (w.visible === null ? null : { visible: w.visible, active: true }),
    layout: () => w.tree,
    shared: (key) => w.store[key],
    setShared: (key, value) => { w.writes.push([key, value]); w.store[key] = value; return null; },
    run: (name, args) => {
      w.runs.push([name, args]);
      if (name === "pane.swap" && w.swapFails) throw new Error(w.swapFails);
      return null;
    },
    notify: (body, level = "error") => w.notes.push([body, level]),
    split: async (args) => {
      w.splits.push(args);
      const pane = `chatW${w.splits.length}`;
      w.panes = [...w.panes, chat({ pane, tab: "tab1" })];
      return { pane, why: null };
    },
    uuid: () => TOKEN,
    now: () => w.at,
  };
  return w;
}

const controlWrites = (w, pane) => w.writes.filter(([key]) => key === controlsKey(pane));
const click = (w, pane, id, action) => { w.store[clickKey(pane)] = { id, pane, control: action === "show-chat" ? "chat" : "terminal", action, at: w.at }; };

async function steps(header, w, n = 1, ms = 250) {
  for (let i = 0; i < n; i += 1) {
    w.at += ms;
    header.step();
    await flush();
  }
}

test("the contract's shown(): the active tab of the active space, and only the zoomed pane of a zoomed tab", () => {
  const spaces = [{ active: true, tabs: [{ id: "tab1", active: true }, { id: "tab2", active: false }, { id: "tab3", active: true, zoomed: true }] }];
  const panes = [term(), term({ pane: "p2", tab: "tab2" }), term({ pane: "p3", tab: "tab3", zoomed: true }), term({ pane: "p4", tab: "tab3" })];
  assert.deepEqual(["p1", "p2", "p3", "p4", "gone"].map((pane) => shown(panes, spaces, pane)), [true, false, true, false, false]);
  assert.equal(shown(panes, [{ active: false, tabs: [{ id: "tab1", active: true }] }], "p1"), false);
});

test("glassHeader finds a layout node whose header content is the glass mod, and nothing else", () => {
  assert.equal(glassHeader(GLASS), true);
  for (const tree of [MINE, null, undefined, "glass", [], { header: { content: { mod: "Glass" } } }, { mod: "glass" }]) assert.equal(glassHeader(tree), false, JSON.stringify(tree));
});

test("the block copy registers in glass.header.publishers, keeps the other names, and publishes a Chat control for a shown terminal pane in the contract's shape", async () => {
  const w = world({ store: { [PUBLISHERS]: ["glass-usage"] } });
  const header = createHeader(w.io);
  await steps(header, w);
  assert.deepEqual(w.store[PUBLISHERS], ["glass-usage", "agent-chat"]);
  const entry = w.store[controlsKey("p1")];
  assert.deepEqual(Object.keys(entry).sort(), ["controls", "expires"]);
  assert.equal(entry.expires, w.at + LEASE_MS);
  assert.deepEqual(entry.controls.map(({ id, action }) => [id, action]), [["chat", "show-chat"]]);
  entry.controls.forEach(drawable);
  assert.deepEqual(w.store[MINE_KEY], ["p1"]);
  await steps(header, w, 3);
  assert.equal(w.writes.filter(([key]) => key === PUBLISHERS).length, 1, "the name is added only once");
});

test("a shown chat pane gets its status mark ahead of a Terminal control, and an idle or seen chat only the Terminal control", async () => {
  const cases = [
    [{ status: "working" }, [MARKS.working, TERMINAL]],
    [{ status: "blocked" }, [MARKS.blocked, TERMINAL]],
    [{ status: "idle", turn: 3 }, [MARKS.done, TERMINAL]],
    [{ status: "idle", turn: 3, labels: { [SESSION_LABEL]: SESSION, [SEEN_LABEL]: "3" } }, [TERMINAL]],
    [{ status: "idle", turn: 0 }, [TERMINAL]],
  ];
  for (const [extra, expected] of cases) {
    const w = world({ panes: [chat()], terminals: [host(extra)], store: { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } } } });
    await steps(createHeader(w.io), w);
    assert.deepEqual(w.store[controlsKey("chat1")].controls, expected, JSON.stringify(extra));
  }
  for (const [status, mark] of Object.entries(MARKS)) {
    assert.equal(mark.id, "status");
    assert.equal(mark.tone, status);
    assert.equal(mark.action, undefined, "a status mark takes no click");
    assert.equal(mark.spin === true, status === "working", "only the working mark spins");
    drawable(mark);
  }
  assert.deepEqual([TERMINAL.id, TERMINAL.action], ["terminal", "show-terminal"]);
  drawable(TERMINAL);
});

test("a chat pane with no session on record, and a mod pane with no terminal, get no controls and no publisher entry", async () => {
  const w = world({ panes: [chat(), { pane: "web1", terminal: null, mod: "browser", tab: "tab1" }], terminals: [host({ status: "working" })] });
  await steps(createHeader(w.io), w, 2);
  assert.deepEqual(w.writes, []);
});

test("nothing is published while the layout's header is not the glass mod, so the mine layout gets no redraw", async () => {
  const w = world({ tree: MINE });
  await steps(createHeader(w.io), w, 50, 1000);
  assert.deepEqual(w.writes, []);
});

test("the lease renews 10 s after the last write and not before, only for shown panes", async () => {
  const w = world({ panes: [term(), term({ pane: "p2", terminal: "t2", tab: "tab2" })] });
  const header = createHeader(w.io);
  await steps(header, w);
  const first = w.at;
  await steps(header, w, RENEW_MS / 250 - 1);
  assert.equal(controlWrites(w, "p1").length, 1, "no renewal before 10 s");
  await steps(header, w);
  assert.equal(w.at - first, RENEW_MS);
  assert.equal(controlWrites(w, "p1").length, 2);
  assert.equal(w.store[controlsKey("p1")].expires, w.at + LEASE_MS);
  assert.deepEqual(controlWrites(w, "p2"), [], "a pane in an inactive tab is never published");
});

test("no pane renews while the window is not visible or there is no window, and a pane shows its controls again at once when the window returns after the lease's renewal point", async () => {
  const w = world();
  const header = createHeader(w.io);
  await steps(header, w);
  for (const visible of [false, null]) {
    w.visible = visible;
    await steps(header, w, 20, 1000);
    assert.equal(controlWrites(w, "p1").length, 1, String(visible));
  }
  w.visible = true;
  await steps(header, w);
  assert.equal(controlWrites(w, "p1").length, 2);
  assert.equal(w.store[controlsKey("p1")].expires, w.at + LEASE_MS);
});

test("a pane hidden behind a zoom, or by a tab change, is not renewed, and is published again as soon as it shows past the renewal point", async () => {
  const w = world({ panes: [term(), term({ pane: "p2", terminal: "t2", zoomed: true })] });
  const header = createHeader(w.io);
  await steps(header, w);
  assert.equal(controlWrites(w, "p2").length, 1);
  w.tabs = [{ id: "tab1", active: true, zoomed: true }];
  await steps(header, w, 15, 1000);
  assert.equal(controlWrites(w, "p1").length, 1, "the unzoomed pane is hidden, so not renewed");
  assert.ok(controlWrites(w, "p2").length > 1, "the zoomed pane is still shown and renews");
  w.tabs = [{ id: "tab1", active: true }];
  await steps(header, w);
  assert.equal(controlWrites(w, "p1").length, 2);
});

test("a change of status publishes at once, and a pane that stops qualifying while shown is withdrawn with null, once", async () => {
  const w = world({ panes: [chat()], terminals: [host({ status: "working" })], store: { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } } } });
  const header = createHeader(w.io);
  await steps(header, w);
  w.terminals = [host({ status: "blocked" })];
  await steps(header, w);
  assert.deepEqual(w.store[controlsKey("chat1")].controls, [MARKS.blocked, TERMINAL]);
  assert.equal(controlWrites(w, "chat1").length, 2);
  w.store[HOSTED_KEY] = {};
  await steps(header, w, 3);
  assert.equal(w.store[controlsKey("chat1")], null);
  assert.equal(controlWrites(w, "chat1").length, 3);
});

test("a pane that stops qualifying while hidden is left to its lease, with no write", async () => {
  const w = world({ panes: [chat()], terminals: [host()], store: { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } } } });
  const header = createHeader(w.io);
  await steps(header, w);
  w.tabs = [{ id: "tab1", active: false }, { id: "tab2", active: true }];
  w.store[HOSTED_KEY] = {};
  await steps(header, w, 5);
  assert.equal(controlWrites(w, "chat1").length, 1);
});

test("a gone pane loses its controls, its click and its place in the list, and close() withdraws every listed pane", async () => {
  const w = world({ panes: [term(), term({ pane: "p2", terminal: "t2" })] });
  const header = createHeader(w.io);
  await steps(header, w);
  click(w, "p2", "c1", "show-chat");
  w.panes = [term()];
  await steps(header, w);
  assert.equal(w.store[controlsKey("p2")], null);
  assert.equal(w.store[clickKey("p2")], null);
  assert.deepEqual(w.store[MINE_KEY], ["p1"]);
  header.close();
  assert.equal(w.store[controlsKey("p1")], null);
  const before = w.writes.length;
  header.close();
  assert.equal(w.writes.length, before, "a second close writes nothing");
});

test("a Chat click splits a chat pane, puts it in the terminal's place and hands it over unmarked, once per click id", async () => {
  const w = world();
  const header = createHeader(w.io);
  await steps(header, w);
  click(w, "p1", "c1", "show-chat");
  await steps(header, w, 4);
  assert.deepEqual(w.splits, [{ direction: "right", pane: "p1", mod: "agent-chat", props: { takeover: TOKEN } }]);
  assert.deepEqual(w.runs, [["pane.zoom", { pane: "chatW1" }], ["pane.swap", { pane: "chatW1", target: "p1" }]]);
  const { at, ...entry } = w.store[TAKEOVER_KEY][TOKEN];
  assert.deepEqual(entry, { terminal: "t1", pane: "p1", chat: "chatW1", machine: null, cwd: "/work" }, "the same hand-off agent-chat-pane's Chat button writes, with no auto mark");
  assert.equal(w.store[TAKING_KEY].t1, at);
  assert.deepEqual(w.store[CLAIMS_KEY], { p1: "c1" });
  assert.deepEqual(w.notes, []);
});

test("beside another pane the chat is not zoomed, and a failed swap closes the chat, keeps the terminal and frees the switch", async () => {
  const w = world({ panes: [term(), term({ pane: "p2", terminal: "t2" })] });
  w.swapFails = "no such pane";
  const header = createHeader(w.io);
  await steps(header, w);
  click(w, "p1", "c1", "show-chat");
  await steps(header, w);
  assert.deepEqual(w.runs, [["pane.swap", { pane: "chatW1", target: "p1" }], ["pane.close", { pane: "chatW1" }]]);
  assert.equal(w.notes.length, 1);
  assert.equal(w.store[TAKEOVER_KEY], undefined);
  assert.deepEqual(w.store[TAKING_KEY], {});
});

test("a Chat click whose split Herdr refuses, or on a tab no space lists, gives a notice and leaves no taking mark, no takeover entry and no moved pane", async () => {
  const refused = world();
  refused.io.split = async (args) => {
    refused.splits.push(args);
    return { pane: null, why: "no room" };
  };
  const unlisted = world({ panes: [term({ tab: "tab7" })] });
  for (const [name, w] of [["refused split", refused], ["unlisted tab", unlisted]]) {
    const header = createHeader(w.io);
    await steps(header, w);
    click(w, "p1", "c1", "show-chat");
    await steps(header, w, 4);
    assert.equal(w.notes.length, 1, name);
    assert.equal(Object.hasOwn(w.store[TAKING_KEY] ?? {}, "t1"), false, name);
    assert.equal(w.store[TAKEOVER_KEY], undefined, name);
    assert.deepEqual(w.runs, [], name);
    assert.deepEqual(w.panes.map((p) => p.pane), ["p1"], name);
  }
  assert.equal(refused.splits.length, 1);
  assert.equal(unlisted.splits.length, 0);
});

test("a zoomed terminal alone in its tab whose swap fails unzooms the terminal again, closes the chat and frees the switch", async () => {
  const w = world({ panes: [term({ zoomed: true })], tabs: [{ id: "tab1", active: true, zoomed: true }] });
  w.swapFails = "no such pane";
  const header = createHeader(w.io);
  await steps(header, w);
  click(w, "p1", "c1", "show-chat");
  await steps(header, w);
  assert.deepEqual(w.runs, [["pane.zoom", { pane: "chatW1" }], ["pane.swap", { pane: "chatW1", target: "p1" }], ["pane.zoom", { pane: "p1" }], ["pane.close", { pane: "chatW1" }]]);
  assert.equal(Object.hasOwn(w.store[TAKING_KEY], "t1"), false);
  assert.equal(w.store[TAKEOVER_KEY], undefined);
});

test("the shared click record keeps only panes that still exist", async () => {
  const w = world({ panes: [term(), term({ pane: "p2", terminal: "t2" })] });
  const header = createHeader(w.io);
  await steps(header, w);
  click(w, "p1", "c1", "show-chat");
  await steps(header, w);
  assert.deepEqual(w.store[CLAIMS_KEY], { p1: "c1" });
  w.panes = w.panes.filter((p) => p.pane !== "p1");
  click(w, "p2", "c2", "show-chat");
  await steps(header, w);
  assert.deepEqual(w.store[CLAIMS_KEY], { p2: "c2" });
});

test("a Terminal click writes the same switch entry as agent-chat-pane's button and runs agent-chat.switch once", async () => {
  const w = world({ panes: [chat()], terminals: [host()], store: { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } } } });
  const header = createHeader(w.io);
  await steps(header, w);
  click(w, "chat1", "c1", "show-terminal");
  await steps(header, w, 4);
  assert.deepEqual(w.store[SWITCH_KEY], paneWithSwitch(undefined, "chat1", SESSION, w.at - 3 * 250));
  assert.deepEqual(w.runs, [["agent-chat.switch", undefined]]);
});

test("the click on record when a copy first meets a pane is taken as handled, and a pane first met with no record acts on its first click", async () => {
  const w = world({ panes: [term(), term({ pane: "p2", terminal: "t2" })] });
  click(w, "p1", "old", "show-chat");
  const header = createHeader(w.io);
  await steps(header, w, 3);
  assert.deepEqual(w.splits, []);
  click(w, "p2", "c1", "show-chat");
  await steps(header, w);
  assert.deepEqual(w.splits.map((s) => s.pane), ["p2"]);
});

test("a click record that is not well formed, or names an action the pane does not offer, does nothing", async () => {
  const w = world({ panes: [term(), chat()], terminals: [host()], store: { [HOSTED_KEY]: {} } });
  const header = createHeader(w.io);
  await steps(header, w);
  w.store[clickKey("p1")] = { id: 7, action: "show-chat" };
  click(w, "chat1", "c1", "show-terminal");
  await steps(header, w);
  w.store[clickKey("p1")] = { id: "c2", pane: "p1", action: "show-terminal" };
  await steps(header, w);
  assert.deepEqual(w.splits, []);
  assert.deepEqual(w.runs, []);
  assert.equal(w.store[CLAIMS_KEY], undefined);
});

test("a chat pane's own copy publishes and acts only for its own pane", async () => {
  const w = world({ panes: [term(), chat()], terminals: [host({ status: "working" })], store: { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } } } });
  const header = createHeader(w.io, "chat1");
  await steps(header, w);
  assert.deepEqual(controlWrites(w, "p1"), []);
  assert.deepEqual(w.store[controlsKey("chat1")].controls, [MARKS.working, TERMINAL]);
  click(w, "p1", "c1", "show-chat");
  click(w, "chat1", "c2", "show-terminal");
  await steps(header, w);
  assert.deepEqual(w.splits, []);
  assert.deepEqual(w.runs, [["agent-chat.switch", undefined]]);
  header.close();
  assert.equal(w.store[controlsKey("chat1")], null);
});

test("with the block copy and a chat pane's copy both running, each click switches once and each renewal is written once", async () => {
  const w = world({ panes: [term(), chat()], terminals: [host()], store: { [HOSTED_KEY]: { chat1: { session: SESSION, machine: null } } } });
  const block = createHeader(w.io);
  const own = createHeader(w.io, "chat1");
  const both = async (n) => {
    for (let i = 0; i < n; i += 1) {
      w.at += 250;
      block.step();
      own.step();
      await flush();
    }
  };
  await both(1);
  assert.equal(controlWrites(w, "chat1").length, 1);
  await both(RENEW_MS / 250);
  assert.equal(controlWrites(w, "chat1").length, 2, "one write per renewal across both copies");
  click(w, "chat1", "c1", "show-terminal");
  click(w, "p1", "c2", "show-chat");
  await both(4);
  assert.deepEqual(w.runs.filter(([name]) => name === "agent-chat.switch").length, 1);
  assert.equal(w.splits.length, 1);
  const later = createHeader(w.io, "chat1");
  later.step();
  w.store[CLAIMS_KEY] = { ...w.store[CLAIMS_KEY], chat1: "c9" };
  click(w, "chat1", "c9", "show-terminal");
  later.step();
  assert.equal(w.runs.filter(([name]) => name === "agent-chat.switch").length, 1, "a click another copy claimed is not acted on again");
});

test("a Chat click while agent-chat-pane's own switch of that terminal runs starts nothing and says so", async () => {
  const w = world();
  const header = createHeader(w.io);
  await steps(header, w);
  w.store[TAKING_KEY] = withTaking(undefined, "t1", w.at);
  click(w, "p1", "c1", "show-chat");
  await steps(header, w);
  assert.deepEqual(w.splits, []);
  assert.deepEqual(w.notes, [["A switch of this terminal to a chat already runs. Wait for its outcome.", "info"]]);
});

test("a pane that goes while the window is not visible is swept only once the window is visible again", async () => {
  const w = world({ panes: [term(), term({ pane: "p2", terminal: "t2" })] });
  const header = createHeader(w.io);
  await steps(header, w);
  w.visible = false;
  w.panes = [term()];
  const before = w.writes.length;
  await steps(header, w, 5);
  assert.equal(w.writes.length, before);
  w.visible = true;
  await steps(header, w);
  assert.equal(w.store[controlsKey("p2")], null);
  assert.deepEqual(w.store[MINE_KEY], ["p1"]);
});
