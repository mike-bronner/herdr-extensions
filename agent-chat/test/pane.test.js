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
        if (k === "id") id = args[0];
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) globalThis.drawn.push([id, String(args[0])]);
        if (k === "on_click") globalThis.clicks.set(id, args[0]);
        if (["bg", "font_medium", "border_t", "border_b"].includes(k)) globalThis.styles.push([id, k, ...args]);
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
  "gpui-base": `${element} export const h_flex = () => make();`,
  herdr: ["checking", "focused", "home", "layout", "nextCommand", "panes", "props", "run", "setShared", "shared", "theme"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: Pane, toggle } = await import("../mods/agent-chat-pane/main.js");
const { activityOf, nextView, pairOf, shownOf, switchCommand } = await import("../mods/agent-chat-pane/pair.js");

const claude = { name: "Claude Code", agent: true, icon: "icons/claude.svg", tint: false };
const term = (extra = {}) => ({ pane: "p1", terminal: "t1", tab: "tab1", title: "claude", name: null, cwd: "/home/me/work", status: "working", program: claude, focused: false, zoomed: false, ...extra });
const chat = (extra = {}) => ({ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", title: "agent-chat", name: null, focused: false, zoomed: false, ...extra });
const plain = (extra = {}) => ({ pane: "p2", terminal: "t2", tab: "tab1", title: "zsh", name: null, cwd: "/home/me", status: null, program: { name: "zsh", shell: true }, focused: false, zoomed: false, ...extra });

let livePanes, store, commands, focusedNow, shownProps, waiting, checkingNow, position;

beforeEach(() => {
  livePanes = [term(), chat(), plain()];
  store = { "agent-chat.panes": { t1: ["chat1"] } };
  commands = [];
  focusedNow = { pane: "p1", terminal: "t1" };
  shownProps = { pane: "p1", terminal: "t1" };
  waiting = [];
  checkingNow = false;
  position = "top";
  globalThis.host = {
    checking: () => checkingNow,
    focused: () => focusedNow,
    home: () => "/home/me",
    layout: () => ({ type: "row", children: [{ type: "block", content: { tab: "active", pane: { header: { position } } } }] }),
    nextCommand: () => new Promise((resolve) => waiting.push(resolve)),
    panes: () => livePanes.map((p) => ({ ...p })),
    props: () => shownProps,
    run: (name, args) => { commands.push([name, args]); return null; },
    setShared: (key, value) => { store[key] = value; return null; },
    shared: (key) => store[key],
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
  };
});

function context() {
  const cx = { notified: 0, stopped: 0, notify() { cx.notified += 1; }, stop_propagation() { cx.stopped += 1; }, spawn(body) { return Promise.resolve().then(() => body(cx)); } };
  return cx;
}

function draw(pane, { hovered = false } = {}) {
  shownProps = { pane };
  globalThis.drawn = [];
  globalThis.styles = [];
  globalThis.icons = [];
  globalThis.clicks = new Map();
  const view = new Pane();
  view.init(shownProps, context());
  view.hovered = hovered;
  view.render(context());
  return { texts: globalThis.drawn.map(([, text]) => text), drawn: globalThis.drawn, clicks: globalThis.clicks, icons: globalThis.icons, view };
}

const marked = (id) => globalThis.styles.some(([at, k]) => at === id && k === "font_medium");
const click = (clicks, id) => {
  const cx = context();
  clicks.get(id)({}, cx);
  return cx;
};
const flush = () => new Promise((r) => setTimeout(r, 0));

test("a terminal pane finds its chat in the same tab, and the chat pane finds its terminal through the shared record", () => {
  const record = { t1: ["chat1"] };
  assert.deepEqual(pairOf(livePanes, record, "p1"), { terminal: livePanes[0], chat: livePanes[1] });
  assert.deepEqual(pairOf(livePanes, record, "chat1"), { terminal: livePanes[0], chat: livePanes[1] });
  assert.equal(pairOf(livePanes, record, "p2"), null, "a terminal with no chat");
  assert.equal(pairOf(livePanes, record, "nope"), null);
  assert.equal(pairOf(livePanes, {}, "p1"), null);
  assert.equal(pairOf(livePanes, {}, "chat1"), null, "a chat no record names");
  for (const bad of [null, undefined, "t1", ["chat1"], { t1: "chat1" }]) {
    assert.equal(pairOf(livePanes, bad, "p1"), null, JSON.stringify(bad));
    assert.equal(pairOf(livePanes, bad, "chat1"), null, JSON.stringify(bad));
  }
  const apart = [term(), chat({ tab: "tab2" })];
  assert.equal(pairOf(apart, record, "p1"), null, "a chat in another tab");
  assert.equal(pairOf(apart, record, "chat1"), null, "a terminal in another tab");
  const twice = [term({ pane: "p0", tab: "tab2" }), term(), chat({ pane: "chat0", tab: "tab2" }), chat()];
  assert.equal(pairOf(twice, { t1: ["chat0", "chat1"] }, "p1").chat.pane, "chat1");
  assert.equal(pairOf(twice, { t1: ["chat0", "chat1"] }, "chat1").terminal.pane, "p1");
  assert.equal(pairOf([term(), chat({ mod: "other" })], record, "p1"), null, "a pane that is not agent-chat");
  assert.equal(pairOf(null, record, "p1"), null);
});

test("two pairs in one tab each find their own counterpart", () => {
  const four = [term(), chat({ pane: "chatA" }), term({ pane: "p3", terminal: "t3" }), chat({ pane: "chatB" })];
  const record = { t1: ["chatA"], t3: ["chatB"] };
  const ends = (pane) => { const pair = pairOf(four, record, pane); return [pair.terminal.pane, pair.chat.pane]; };
  assert.deepEqual(ends("p1"), ["p1", "chatA"]);
  assert.deepEqual(ends("chatA"), ["p1", "chatA"]);
  assert.deepEqual(ends("p3"), ["p3", "chatB"]);
  assert.deepEqual(ends("chatB"), ["p3", "chatB"]);
});

test("a chat whose recorded terminal has no pane is unpaired, and a terminal with two chats drives the first one Herdr lists", () => {
  assert.equal(pairOf(livePanes, { tX: ["chat1"] }, "chat1"), null);
  assert.equal(pairOf(livePanes, { tX: ["chat1"] }, "p1"), null);
  const two = [term(), chat({ pane: "chatB" }), chat({ pane: "chatA" })];
  const record = { t1: ["chatA", "chatB"] };
  assert.equal(pairOf(two, record, "p1").chat.pane, "chatB", "panes() order, not record order");
  assert.equal(pairOf(two, record, "chatA").terminal.pane, "p1");
  assert.equal(pairOf(two, record, "chatB").terminal.pane, "p1");
});

test("the shown view is the zoomed one of the pair, and the switch moves the zoom or only focuses a pane already shown", () => {
  const pair = (t, c) => ({ terminal: term(t), chat: chat(c) });
  assert.equal(shownOf(pair({}, {})), null);
  assert.equal(shownOf(pair({ zoomed: true }, {})), "terminal");
  assert.equal(shownOf(pair({}, { zoomed: true })), "chat");
  assert.equal(nextView(pair({}, {}), "p1"), "chat");
  assert.equal(nextView(pair({}, {}), "chat1"), "terminal");
  assert.equal(nextView(pair({}, {}), "p9"), "chat");
  assert.equal(nextView(pair({ zoomed: true }, {}), "chat1"), "chat");
  assert.equal(nextView(pair({}, { zoomed: true }), "p1"), "terminal");
  assert.deepEqual(switchCommand(pair({ zoomed: true }, {}), "chat"), ["pane.zoom", { pane: "chat1" }]);
  assert.deepEqual(switchCommand(pair({}, { zoomed: true }), "terminal"), ["pane.zoom", { pane: "p1" }]);
  assert.deepEqual(switchCommand(pair({}, {}), "terminal"), ["pane.zoom", { pane: "p1" }]);
  assert.deepEqual(switchCommand(pair({}, { zoomed: true }), "chat"), ["pane.focus", { pane: "chat1" }], "zoom on the zoomed pane would unzoom it");
});

test("an ordinary terminal pane keeps Herdr's header: icon, name, folder, status, focus on click, and the four pane buttons on hover", () => {
  livePanes = [term(), plain({ status: "blocked" })];
  const { texts, clicks, icons } = draw("p2");
  assert.deepEqual(texts, ["zsh", "~", "Needs you"]);
  assert.deepEqual(icons, []);
  click(clicks, "pane-head-p2");
  assert.deepEqual(commands, [["pane.focus", { pane: "p2" }]]);
  const hover = draw("p2", { hovered: true });
  assert.deepEqual(hover.icons, ["mods/agent-chat-pane/split-right.svg", "mods/agent-chat-pane/split-down.svg", "mods/agent-chat-pane/zoom.svg", "mods/agent-chat-pane/close.svg"]);
  commands = [];
  for (const id of ["ph-r-p2", "ph-d-p2", "ph-z-p2", "ph-x-p2"]) assert.equal(click(hover.clicks, id).stopped, 1, id);
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p2" }], ["pane.split", { direction: "down", pane: "p2" }], ["pane.zoom", { pane: "p2" }], ["pane.close", { pane: "p2" }]]);
  assert.ok(!hover.texts.includes("Terminal") && !hover.texts.includes("Chat") && !hover.texts.includes("Latest"));
  livePanes = [plain({ zoomed: true, status: "done", name: "build" })];
  const zoomed = draw("p2", { hovered: true });
  assert.deepEqual(zoomed.texts, ["build", "~"]);
  assert.ok(zoomed.icons.includes("mods/agent-chat-pane/unzoom.svg"));
  assert.deepEqual(draw("gone").texts, [], "a pane the app no longer lists draws nothing");
});

test("the copied header keeps Herdr's divider side and status marks: bottom position, spinner while working, dot when done", () => {
  livePanes = [plain({ status: "working" })];
  draw("p2");
  assert.ok(globalThis.styles.some(([at, k]) => at === "pane-head-p2" && k === "border_b"));
  assert.ok(!globalThis.styles.some(([at, k]) => at === "pane-head-p2" && k === "border_t"));
  assert.deepEqual(globalThis.icons, ["mods/workspace-chrome/spinner.svg"]);
  position = "bottom";
  livePanes = [plain({ status: "done" })];
  const { texts } = draw("p2");
  assert.ok(globalThis.styles.some(([at, k]) => at === "pane-head-p2" && k === "border_t"));
  assert.ok(!globalThis.styles.some(([at, k]) => at === "pane-head-p2" && k === "border_b"));
  assert.deepEqual(globalThis.icons, []);
  assert.ok(globalThis.styles.some(([, k, color]) => k === "bg" && color === "done"), "the done dot");
  assert.deepEqual(texts, ["zsh", "~"]);
  livePanes = [plain({ status: "idle" })];
  draw("p2");
  assert.ok(!globalThis.styles.some(([, k, color]) => k === "bg" && color === "done"));
});

test("a terminal with a chat shows Terminal and Chat, marks the zoomed one, and a click shows the chosen pane", () => {
  const { texts, clicks, icons } = draw("p1");
  assert.deepEqual(texts, ["Claude Code", "~/work", "Terminal", "Chat"]);
  assert.ok(icons.includes("icons/claude.svg") && icons.includes("mods/workspace-chrome/spinner.svg"));
  assert.ok(!marked("ph-terminal-p1") && !marked("ph-chat-p1"), "neither fills the tab yet");
  assert.equal(click(clicks, "ph-chat-p1").stopped, 1);
  assert.deepEqual(commands, [["pane.zoom", { pane: "chat1" }]]);
  livePanes = [term({ zoomed: true, focused: true }), chat(), plain()];
  commands = [];
  const zoomed = draw("p1");
  assert.ok(marked("ph-terminal-p1") && !marked("ph-chat-p1"));
  click(zoomed.clicks, "ph-terminal-p1");
  click(zoomed.clicks, "ph-chat-p1");
  assert.deepEqual(commands, [["pane.focus", { pane: "p1" }], ["pane.zoom", { pane: "chat1" }]]);
});

test("the chat pane's header carries its terminal's label and status, Latest and the switch, with Chat marked while it is zoomed", () => {
  livePanes = [term({ status: "blocked" }), chat({ zoomed: true, focused: true }), plain()];
  const { texts, clicks, icons } = draw("chat1");
  assert.deepEqual(texts, ["Claude Code", "~/work", "Needs you", "Latest", "Terminal", "Chat"]);
  assert.ok(icons.includes("icons/claude.svg"));
  assert.ok(marked("ph-chat-chat1") && !marked("ph-terminal-chat1"));
  assert.equal(click(clicks, "ph-latest-chat1").stopped, 1);
  assert.equal(store["agent-chat.latest"].pane, "chat1");
  assert.ok(Number.isFinite(store["agent-chat.latest"].at));
  assert.deepEqual(commands, []);
  click(clicks, "ph-terminal-chat1");
  assert.deepEqual(commands, [["pane.zoom", { pane: "p1" }]]);
  store["agent-chat.panes"] = {};
  const lost = draw("chat1");
  assert.deepEqual(lost.texts, ["agent-chat", ""], "a chat whose terminal is unknown shows its own title and no switch");
});

test("the chat pane's header shows its terminal's agent activity in every state, as the terminal's own header does, and follows each change", () => {
  const activity = (pane) => {
    const { texts, icons } = draw(pane);
    return {
      texts: texts.filter((text) => !["Latest", "Terminal", "Chat"].includes(text)),
      icons,
      dot: globalThis.styles.some(([, k, color]) => k === "bg" && color === "done"),
    };
  };
  const expected = {
    working: { texts: ["Claude Code", "~/work"], icons: ["icons/claude.svg", "mods/workspace-chrome/spinner.svg"], dot: false },
    blocked: { texts: ["Claude Code", "~/work", "Needs you"], icons: ["icons/claude.svg"], dot: false },
    done: { texts: ["Claude Code", "~/work"], icons: ["icons/claude.svg"], dot: true },
    idle: { texts: ["Claude Code", "~/work"], icons: ["icons/claude.svg"], dot: false },
    null: { texts: ["Claude Code", "~/work"], icons: ["icons/claude.svg"], dot: false },
  };
  for (const status of ["working", "blocked", "done", "idle", null, "working"]) {
    livePanes = [term({ status }), chat({ zoomed: true, focused: true }), plain()];
    assert.deepEqual(activity("chat1"), expected[status], `chat header, ${status}`);
    assert.deepEqual(activity("p1"), expected[status], `terminal header, ${status}`);
  }
});

test("the activity text is the panel's published step for that terminal while it works or waits, and nothing once it stops", () => {
  const record = { t1: "  Bash:\n run the tests  ", t2: "Read: main.js" };
  assert.equal(activityOf(record, "t1", "working"), "Bash: run the tests");
  assert.equal(activityOf(record, "t1", "blocked"), "Bash: run the tests");
  for (const status of ["done", "idle", null, undefined, "other"]) assert.equal(activityOf(record, "t1", status), "", String(status));
  assert.equal(activityOf(record, "t9", "working"), "", "another terminal's step is not shown");
  assert.equal(activityOf({ t1: "" }, "t1", "working"), "");
  for (const bad of [undefined, null, "Bash", ["Bash"], { t1: 7 }, { t1: { text: "Bash" } }, Object.create({ t1: "inherited" })]) {
    assert.equal(activityOf(bad, "t1", "working"), "", JSON.stringify(bad));
  }
});

test("both headers of a pair show the terminal's activity next to its status, follow each step, and clear it when the agent stops", () => {
  const row = (pane) => draw(pane).drawn.find(([id]) => id === `ph-doing-${pane}`)?.[1] ?? null;
  store["agent-chat.activity"] = { t1: "Bash: run the tests", t2: "stale" };
  for (const [status, shown] of [["working", "Bash: run the tests"], ["blocked", "Bash: run the tests"], ["done", null], ["idle", null], [null, null]]) {
    livePanes = [term({ status }), chat(), plain()];
    assert.equal(row("p1"), shown, `terminal header, ${status}`);
    assert.equal(row("chat1"), shown, `chat header, ${status}`);
  }
  livePanes = [term({ status: "blocked" }), chat({ zoomed: true }), plain()];
  assert.deepEqual(draw("chat1").texts.slice(0, 4), ["Claude Code", "~/work", "Bash: run the tests", "Needs you"]);
  livePanes = [term(), chat(), plain()];
  store["agent-chat.activity"] = { t1: "Edit: main.js" };
  assert.equal(row("p1"), "Edit: main.js");
  assert.equal(row("chat1"), "Edit: main.js");
  delete store["agent-chat.activity"];
  assert.equal(row("p1"), null, "no published step shows no text");
});

test("an ordinary pane shows no activity text, even when a step is recorded for its terminal", () => {
  store["agent-chat.activity"] = { t2: "Bash: run the tests" };
  livePanes = [term(), chat(), plain({ status: "working" })];
  const { texts, drawn } = draw("p2");
  assert.deepEqual(texts, ["zsh", "~"]);
  assert.ok(!drawn.some(([id]) => id === "ph-doing-p2"));
});

function copy(pane) {
  shownProps = { pane };
  const view = new Pane();
  view.init(shownProps, context());
  return () => { shownProps = { pane }; toggle(); };
}

test("the toggle key shows the other pane of the focused pair, and only the focused pane's header copy acts", () => {
  const copies = ["p1", "chat1", "p2"].map(copy);
  const press = () => copies.forEach((hear) => hear());
  press();
  assert.deepEqual(commands, [["pane.zoom", { pane: "chat1" }]], "three copies hear the press and one acts");
  livePanes = [term(), chat({ zoomed: true, focused: true }), plain()];
  focusedNow = { pane: "chat1", terminal: null };
  commands = [];
  press();
  assert.deepEqual(commands, [["pane.zoom", { pane: "p1" }]]);
  commands = [];
  focusedNow = { pane: "p2", terminal: "t2" };
  press();
  focusedNow = null;
  press();
  focusedNow = { pane: "p9", terminal: null };
  press();
  assert.deepEqual(commands, [], "a pane with no chat, no focused pane, or a focused pane with no header copy");
});

test("the toggle command from Herdr runs the switch, and other commands do nothing", async () => {
  draw("p1");
  await flush();
  assert.equal(waiting.length, 1, "each copy listens for commands");
  waiting.shift()("toggle");
  await flush();
  assert.deepEqual(commands, [["pane.zoom", { pane: "chat1" }]]);
  waiting.shift()("other");
  await flush();
  assert.equal(commands.length, 1);
});

test("during a check the header listens for no command", async () => {
  checkingNow = true;
  draw("p1");
  await flush();
  assert.equal(waiting.length, 0);
});

test("the header records the version of Herdr's pane mod it was cloned from, and the keys file binds the toggle", () => {
  const mod = JSON.parse(readFileSync(new URL("../mods/agent-chat-pane/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(mod.cloned_from, { name: "pane", version: "0.1.18" });
  const keys = JSON.parse(readFileSync(new URL("../keys.json", import.meta.url), "utf8"));
  assert.deepEqual(keys, { global: { "cmd-shift-j": "agent-chat-pane.toggle" } });
});
