import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

const element = `
const childable = (c) => ["string", "number", "boolean"].includes(typeof c) || (typeof c === "function" && c.__element === true);
const refuse = (c) => { throw new TypeError("child(value) expects an element, a string, or an entity, got " + (Array.isArray(c) ? "an array" : typeof c)); };
const make = (path = null) => {
  let id = null;
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then" || typeof k === "symbol") return undefined;
      if (k === "__element") return true;
      return (...args) => {
        if (k === "child" && !childable(args[0])) refuse(args[0]);
        if (k === "children") { if (typeof args[0]?.[Symbol.iterator] !== "function") refuse(args[0]); [...args[0]].filter((c) => !childable(c)).forEach(refuse); }
        if (k === "id") id = args[0];
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && typeof args[0] === "string") globalThis.texts.push([id, args[0]]);
        if (k === "on_click") globalThis.clicks.set(id, args[0]);
        if (k === "on_hover") globalThis.hovers.set(id, args[0]);
        if (k === "accessibility_label") globalThis.labels.set(id, args[0]);
        if (k === "hover" || k === "active") {
          const at = id;
          const state = new Proxy({}, { get: (_s, m) => (...a) => { globalThis.styles.push([at, k, m, a]); return state; } });
          args[0](state);
        } else globalThis.styles.push([id ?? path, "idle", k, args]);
        globalThis.calls.push([id ?? path, k]);
        return el;
      };
    },
    apply: () => el,
  });
  return el;
};
`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => make(); export const svg = (path) => { globalThis.icons.push(path); return make(path); }; export const image = (path) => { globalThis.icons.push(path); return make(path); };`,
  "gpui-base": `${element} export const h_flex = () => make();`,
  herdr: ["home", "layout", "panes", "props", "run", "setShared", "shared", "spaces", "terminals", "theme", "window"].map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: Glass } = await import("../mods/glass/main.js");
const { div } = await import("gpui-kit");

const shell = (extra = {}) => ({ pane: "p1", terminal: "t1", tab: "a1", title: "t1", name: null, cwd: "/home/me/shop", branch: null, status: null, program: { name: "zsh", shell: true }, focused: true, zoomed: false, program_background: null, ...extra });
const chat = (extra = {}) => ({ pane: "c1", terminal: null, mod: "agent-chat", tab: "a1", title: "agent-chat", name: null, cwd: null, status: null, program: null, focused: false, zoomed: false, program_background: null, ...extra });
const frame = (header) => ({ id: "root", type: "row", children: [{ id: "main", type: "block", content: { tab: "active", pane: { header } } }] });

let livePanes, liveTerminals, liveSpaces, liveWindow, shownProps, shownLayout, commands, store, writes, timers;

beforeEach(() => {
  Object.assign(globalThis, { texts: [], clicks: new Map(), hovers: new Map(), labels: new Map(), calls: [], icons: [], styles: [] });
  livePanes = [shell()];
  liveTerminals = [];
  liveSpaces = [{ id: "s1", active: true, tabs: [{ id: "a1", active: true, zoomed: false }, { id: "a2", active: false, zoomed: false }] }];
  liveWindow = { visible: true };
  store = new Map();
  writes = [];
  timers = [];
  shownProps = { pane: "p1", terminal: "t1" };
  shownLayout = frame({ content: { mod: "glass" } });
  commands = [];
  globalThis.host = {
    home: () => "/home/me",
    layout: () => shownLayout,
    panes: () => livePanes,
    props: () => shownProps,
    run: (name, args) => commands.push([name, args]),
    setShared: (key, value) => { writes.push(key); store.set(key, value); },
    shared: (key) => store.get(key),
    spaces: () => liveSpaces,
    terminals: () => liveTerminals,
    theme: () => new Proxy({}, { get: (_t, k) => `#${String(k)}` }),
    window: () => liveWindow,
  };
});

function draw({ hovered = false } = {}) {
  Object.assign(globalThis, { texts: [], clicks: new Map(), hovers: new Map(), labels: new Map(), calls: [], icons: [], styles: [] });
  const view = new Glass();
  view.init(null, { timer: { every: (ms, tick) => timers.push(tick) } });
  view.hovered = hovered;
  view.render();
  return view;
}

const called = (id, method) => globalThis.calls.some(([at, k]) => at === id && k === method);
const textOf = (id) => globalThis.texts.filter(([at]) => at === id).map(([, text]) => text);
const click = (id) => globalThis.clicks.get(id)(null, { stop_propagation() {} });

test("the test element refuses what Herdr's child() and children() refuse, so a render that passes one fails", () => {
  for (const bad of [[div()], [], null, undefined, {}]) assert.throws(() => div().child(bad), TypeError);
  for (const bad of [[[div()]], [null], [undefined], [{}], null, undefined, {}, div()]) assert.throws(() => div().children(bad), TypeError);
  assert.doesNotThrow(() => div().child(div()).child("a").child(1).child(false).children([div(), "b", 2, true]).children(new Set([div()])));
});

test("a block with no pane in its props draws no header", () => {
  shownProps = {};
  draw();
  assert.equal(called("pane-head-p1", "id"), false);
});

test("a pane Herdr no longer lists draws no header", () => {
  livePanes = [];
  draw();
  assert.equal(called("pane-head-p1", "id"), false);
});

test("a top header draws its divider on the bottom edge, the edge that faces the terminal", () => {
  for (const header of [{ content: { mod: "glass" } }, { content: { mod: "glass" }, position: "top" }]) {
    shownLayout = frame(header);
    draw();
    assert.equal(called("pane-head-p1", "border_b"), true);
    assert.equal(called("pane-head-p1", "border_t"), false);
  }
});

test("a bottom header draws its divider on the top edge", () => {
  shownLayout = frame({ content: { mod: "glass" }, position: "bottom" });
  draw();
  assert.equal(called("pane-head-p1", "border_t"), true);
  assert.equal(called("pane-head-p1", "border_b"), false);
});

test("the header reads its position from the shown child of a stack", () => {
  shownLayout = { id: "root", type: "stack", active: "b", children: [
    { id: "a", type: "block", content: { tab: "active", pane: { header: { position: "top" } } } },
    { id: "b", type: "block", content: { tab: "active", pane: { header: { position: "bottom" } } } },
  ] };
  draw();
  assert.equal(called("pane-head-p1", "border_t"), true);
});

test("the header fills its own ground, and leaves it to Herdr when the program sets a background", () => {
  draw();
  assert.equal(called("pane-head-p1", "bg"), true);
  livePanes = [shell({ program_background: "#101820" })];
  draw();
  assert.equal(called("pane-head-p1", "bg"), false);
  assert.equal(called("pane-head-p1", "border_b"), true);
});

test("the header shows the pane's own name, and follows it when the name changes", () => {
  for (const name of ["first", "second"]) {
    livePanes = [shell({ name })];
    draw();
    assert.deepEqual(textOf("gh-name-p1"), [name]);
  }
});

test("the folder is shown relative to home, with the branch only when the pane has one", () => {
  const pane = shell({ branch: "topic" });
  livePanes = [pane];
  draw();
  const [withBranch] = textOf("gh-folder-p1");
  livePanes = [shell()];
  draw();
  const [withoutBranch] = textOf("gh-folder-p1");
  assert.ok(withBranch.includes(pane.branch));
  assert.ok(!withoutBranch.includes(pane.branch));
  assert.ok(withBranch.startsWith(withoutBranch));
  for (const shown of [withBranch, withoutBranch]) {
    assert.ok(shown.includes(pane.cwd.slice(globalThis.host.home().length)));
    assert.ok(!shown.includes(globalThis.host.home()));
  }
});

test("a shell pane without a name is named by its program, even when it has a real title", () => {
  const pane = shell({ title: "notes" });
  livePanes = [pane];
  draw();
  assert.deepEqual(textOf("gh-name-p1"), [pane.program.name]);
});

test("a terminal address is not a name: a program pane falls back to its program, and a real title names it", () => {
  const program = { name: "vim" };
  const named = (title, terminal = "t1") => {
    livePanes = [shell({ terminal, title, program })];
    draw();
    return textOf("gh-name-p1");
  };
  assert.deepEqual(named("t1"), [program.name]);
  assert.deepEqual(named("t42"), [program.name]);
  assert.deepEqual(named("devbox/t4", "devbox/t4"), [program.name]);
  assert.deepEqual(named("notes"), ["notes"]);
});

test("a chat pane gets the same header, named by its title, without any chat mod", () => {
  const pane = chat({ title: "review" });
  livePanes = [pane];
  shownProps = { pane: "c1", terminal: null };
  draw();
  assert.equal(called("pane-head-c1", "border_b"), true);
  assert.deepEqual(textOf("gh-name-c1"), [pane.title]);
});

const SESSION = "0f8e2c4a-1b3d-4e5f-8a9b-0c1d2e3f4a5b";
const CHAT_ICON = "mods/agent-chat/message-square.svg";
const hostTerminal = (extra = {}) => ({ address: "t9", state: "live", status: "idle", turn: 0, labels: { "agent-chat.session": SESSION }, report: { title: "Fix the login form" }, ...extra });
const showChat = (pane = {}, terminals = [hostTerminal()], hosted = { c1: { session: SESSION, machine: null } }) => {
  livePanes = [shell(), chat({ program: { icon: CHAT_ICON, tint: true }, ...pane })];
  liveTerminals = terminals;
  store.set("agent-chat.hosted", hosted);
  shownProps = { pane: "c1", terminal: null };
};

test("an agent-chat pane is named by its live host's session title, and follows it when it changes", () => {
  for (const title of ["first session", "second session"]) {
    showChat({}, [hostTerminal({ report: { title } })]);
    draw();
    assert.deepEqual(textOf("gh-name-c1"), [title]);
  }
});

test("an agent-chat pane takes the title of the host of its own session, not of another chat's", () => {
  showChat({}, [hostTerminal({ labels: { "agent-chat.session": "9a8b7c6d-1b3d-4e5f-8a9b-0c1d2e3f4a5b" }, report: { title: "other chat" } }), hostTerminal()]);
  draw();
  assert.deepEqual(textOf("gh-name-c1"), [hostTerminal().report.title]);
});

test("an agent-chat pane with no live host falls back to a known session name, never to the mod's name", () => {
  showChat({}, [hostTerminal({ state: "exited" })]);
  draw();
  assert.deepEqual(textOf("gh-name-c1"), [hostTerminal().report.title]);
  showChat({ name: "my review" }, []);
  draw();
  assert.deepEqual(textOf("gh-name-c1"), ["my review"]);
  showChat({ title: "review" }, []);
  draw();
  assert.deepEqual(textOf("gh-name-c1"), ["review"]);
  for (const hosted of [undefined, null, "x", { c1: { session: "not-a-session" } }, { c1: null }]) {
    showChat({}, [hostTerminal({ labels: { "agent-chat.session": "not-a-session" } })], hosted);
    draw();
    const [name] = textOf("gh-name-c1");
    assert.ok(typeof name === "string" && name.trim() !== "", String(hosted));
    assert.notEqual(name, "agent-chat", JSON.stringify(hosted));
    assert.notEqual(name, hostTerminal().report.title, JSON.stringify(hosted));
  }
});

test("an agent-chat pane with a live host but no title falls back to the pane's own name", () => {
  showChat({ name: "my review" }, [hostTerminal({ report: null })]);
  draw();
  assert.deepEqual(textOf("gh-name-c1"), ["my review"]);
});

test("at rest an agent-chat pane shows its host's status mark, and none while it is idle or seen", () => {
  const marks = () => [
    globalThis.icons.includes("mods/workspace-chrome/spinner.svg"),
    called("gh-blocked-c1", "id"),
    called("gh-done-c1", "id"),
  ];
  for (const [host, shown] of [
    [{ status: "working" }, [true, false, false]],
    [{ status: "blocked" }, [false, true, false]],
    [{ status: "idle", turn: 3 }, [false, false, true]],
    [{ status: "idle", turn: 3, labels: { "agent-chat.session": SESSION, "herdr.seen": "3" } }, [false, false, false]],
    [{ status: "idle", turn: 0 }, [false, false, false]],
    [{ status: "working", state: "exited" }, [false, false, false]],
  ]) {
    showChat({}, [hostTerminal(host)]);
    draw();
    assert.deepEqual(marks(), shown, JSON.stringify(host));
  }
});

test("at rest an agent-chat pane hides its program icon, its folder, its zoom chip and every published control", () => {
  showChat({ zoomed: true, cwd: "/home/me/shop" }, [hostTerminal({ status: "working" })]);
  publish("agent-chat", "c1", chatSwitch);
  publish("notes", "c1", [{ id: "pin", label: "Pin", action: "pin" }]);
  publish("marks", "c1", [{ id: "state", icon: "mods/marks/dot.svg", label: "Waiting", tone: "blocked" }]);
  draw();
  assert.deepEqual(textOf("gh-name-c1"), [hostTerminal().report.title]);
  assert.equal(globalThis.icons.includes(CHAT_ICON), false);
  assert.equal(globalThis.icons.includes("mods/workspace-chrome/spinner.svg"), true);
  assert.equal(globalThis.icons.includes("mods/marks/dot.svg"), false);
  assert.deepEqual(textOf("gh-folder-c1").filter(Boolean), []);
  for (const id of ["gh-from-agent-chat-c1", "gh-from-notes-c1", "gh-from-marks-c1", "gh-x-agent-chat:chat-c1", "gh-x-notes:pin-c1", "gh-x-marks:state-c1", "gh-zoomed-c1", "gh-close-c1"]) {
    assert.equal(called(id, "id"), false, id);
  }
});

test("hovering an agent-chat pane shows its icon, its folder, its zoom chip, every published control and the buttons, and each still works", () => {
  showChat({ zoomed: true, cwd: "/home/me/shop" });
  publish("agent-chat", "c1", chatSwitch);
  publish("notes", "c1", [{ id: "pin", label: "Pin", action: "pin" }]);
  const view = draw();
  globalThis.hovers.get("pane-head-c1")(true, { notify() {} });
  assert.equal(view.hovered, true);
  draw({ hovered: true });
  assert.equal(globalThis.icons.includes(CHAT_ICON), true);
  assert.ok(textOf("gh-folder-c1")[0].includes("shop"));
  for (const id of ["gh-x-agent-chat:chat-c1", "gh-x-agent-chat:terminal-c1", "gh-x-notes:pin-c1", "gh-zoomed-c1", "gh-split-right-c1", "gh-close-c1"]) {
    assert.equal(called(id, "id"), true, id);
    assert.equal(called(id, "role"), true, id);
    assert.equal(called(id, "accessibility_label"), true, id);
  }
  click("gh-x-agent-chat:terminal-c1");
  assert.equal(store.get("glass.header.click.agent-chat.c1").action, "show-terminal");
  click("gh-x-notes:pin-c1");
  assert.equal(store.get("glass.header.click.notes.c1").action, "pin");
  click("gh-zoomed-c1");
  click("gh-close-c1");
  assert.deepEqual(commands, [["pane.zoom", { pane: "c1" }], ["pane.close", { pane: "c1" }]]);
});

test("on hover an agent-chat pane shows one status mark: the publisher's when it publishes one, else its own", () => {
  showChat({}, [hostTerminal({ status: "blocked" })]);
  publish("agent-chat", "c1", [{ id: "status", label: "Needs you", tone: "blocked", tooltip: "Claude waits for you" }, chatSwitch[1]]);
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "status", "c1"), true);
  assert.equal(called("gh-blocked-c1", "id"), false);
  publish("agent-chat", "c1", [chatSwitch[1]]);
  draw({ hovered: true });
  assert.equal(called("gh-blocked-c1", "id"), true);
});

const statusMark = { id: "state", icon: "mods/agent-chat/dot.svg", label: "Waiting", tone: "blocked" };

test("a terminal pane at rest keeps its program icon, name, folder, zoom chip, status and published marks, and hides its published buttons", () => {
  livePanes = [shell({ program: { name: "claude", agent: true, icon: "mods/x/claude.svg" }, zoomed: true, status: "working", branch: "main" })];
  publish("agent-chat", "p1", [...chatSwitch, statusMark]);
  publish("notes", "p1", [{ id: "pin", icon: "mods/notes/pin.svg", tooltip: "Pin note", action: "pin" }]);
  draw();
  assert.equal(globalThis.icons.includes("mods/x/claude.svg"), true);
  assert.equal(globalThis.icons.includes("mods/workspace-chrome/spinner.svg"), true);
  assert.equal(called("gh-zoomed-p1", "id"), true);
  assert.deepEqual(textOf("gh-name-p1"), ["claude"]);
  assert.deepEqual(textOf("gh-folder-p1"), ["~/shop · main"]);
  assert.equal(drawn("agent-chat", "state"), true);
  for (const [mod, id] of [["agent-chat", "chat"], ["agent-chat", "terminal"], ["notes", "pin"]]) assert.equal(drawn(mod, id), false, id);
  assert.equal(called("gh-from-notes-p1", "id"), false);
  assert.equal(called("gh-close-p1", "id"), false);
});

test("hovering a terminal pane shows every published control, and each button still works", () => {
  publish("agent-chat", "p1", [...chatSwitch, statusMark]);
  publish("notes", "p1", [{ id: "pin", icon: "mods/notes/pin.svg", tooltip: "Pin note", action: "pin" }]);
  const view = draw();
  globalThis.hovers.get("pane-head-p1")(true, { notify() {} });
  assert.equal(view.hovered, true);
  draw({ hovered: true });
  for (const [mod, id] of [["agent-chat", "chat"], ["agent-chat", "terminal"], ["agent-chat", "state"], ["notes", "pin"]]) assert.equal(drawn(mod, id), true, id);
  click("gh-x-agent-chat:terminal-p1");
  assert.equal(store.get("glass.header.click.agent-chat.p1").action, "show-terminal");
  click("gh-x-notes:pin-p1");
  assert.equal(store.get("glass.header.click.notes.p1").action, "pin");
});

test("a pane of another mod hides its published buttons at rest, keeps its marks, shows the buttons on hover, and is not named as a chat", () => {
  livePanes = [chat({ pane: "c1", mod: "my-chat", title: "my-chat" })];
  liveTerminals = [hostTerminal()];
  store.set("agent-chat.hosted", { c1: { session: SESSION, machine: null } });
  shownProps = { pane: "c1", terminal: null };
  publish("my-chat", "c1", [...chatSwitch, statusMark]);
  draw();
  assert.equal(drawn("my-chat", "chat", "c1"), false);
  assert.equal(drawn("my-chat", "terminal", "c1"), false);
  assert.equal(drawn("my-chat", "state", "c1"), true);
  assert.deepEqual(textOf("gh-name-c1"), ["my-chat"]);
  draw({ hovered: true });
  assert.equal(drawn("my-chat", "chat", "c1"), true);
  assert.equal(drawn("my-chat", "state", "c1"), true);
  click("gh-x-my-chat:chat-c1");
  assert.equal(store.get("glass.header.click.my-chat.c1").action, "show-chat");
});

test("each status shows its own mark, and none shows without a status", () => {
  const marks = () => [
    globalThis.icons.includes("mods/workspace-chrome/spinner.svg"),
    called("gh-blocked-p1", "id"),
    called("gh-done-p1", "id"),
  ];
  for (const [status, shown] of [
    ["working", [true, false, false]],
    ["blocked", [false, true, false]],
    ["done", [false, false, true]],
    ["idle", [false, false, false]],
    [null, [false, false, false]],
  ]) {
    livePanes = [shell({ status })];
    draw();
    assert.deepEqual(marks(), shown, String(status));
  }
});

test("the buttons show only while the pointer is on the header", () => {
  draw();
  assert.equal(called("gh-close-p1", "id"), false);
  draw({ hovered: true });
  assert.equal(called("gh-close-p1", "id"), true);
});

test("hovering the header redraws it with the buttons", () => {
  const view = draw();
  let notified = 0;
  globalThis.hovers.get("pane-head-p1")(true, { notify: () => notified++ });
  assert.equal(view.hovered, true);
  assert.equal(notified, 1);
});

const secondPane = (extra = {}) => {
  livePanes = [shell(), shell({ pane: "p2", terminal: "t2", focused: false, ...extra })];
  shownProps = { pane: "p2", terminal: "t2" };
};

test("the split, zoom and close buttons act on this header's pane, not the first or the focused one, with a name for each", () => {
  secondPane();
  draw({ hovered: true });
  for (const id of ["gh-split-right-p2", "gh-split-down-p2", "gh-zoom-p2", "gh-close-p2"]) {
    click(id);
    assert.equal(called(id, "accessibility_label"), true, id);
  }
  assert.deepEqual(commands, [
    ["pane.split", { direction: "right", pane: "p2" }],
    ["pane.split", { direction: "down", pane: "p2" }],
    ["pane.zoom", { pane: "p2" }],
    ["pane.close", { pane: "p2" }],
  ]);
});

test("a zoomed pane offers unzoom, and its chip shows all panes again", () => {
  secondPane({ zoomed: true });
  draw({ hovered: true });
  assert.ok(globalThis.icons.includes("mods/pane/unzoom.svg"));
  assert.equal(globalThis.icons.includes("mods/pane/zoom.svg"), false);
  click("gh-zoomed-p2");
  assert.deepEqual(commands, [["pane.zoom", { pane: "p2" }]]);
});

test("an unzoomed pane draws no zoom chip, even while the pointer is on the header", () => {
  secondPane();
  draw({ hovered: true });
  assert.equal(called("gh-zoomed-p2", "id"), false);
  secondPane({ zoomed: true });
  draw({ hovered: true });
  assert.equal(called("gh-zoomed-p2", "id"), true);
});

test("a click on the header focuses its own pane, not the first or the focused one", () => {
  secondPane();
  draw();
  click("pane-head-p2");
  assert.deepEqual(commands, [["pane.focus", { pane: "p2" }]]);
});

const PUBLISHERS = "glass.header.publishers";
const soon = () => Date.now() + 60_000;
const publish = (mod, pane, controls, expires = soon()) => {
  store.set(PUBLISHERS, [...new Set([...(store.get(PUBLISHERS) ?? []), mod])]);
  store.set(`glass.header.controls.${mod}.${pane}`, { expires, controls });
};
const chatSwitch = [
  { id: "chat", label: "Chat", action: "show-chat", on: true },
  { id: "terminal", label: "Terminal", action: "show-terminal", on: false },
];
const drawn = (mod, id, pane = "p1") => called(`gh-x-${mod}:${id}-${pane}`, "id");

test("a published control shows in its own pane's header and in no other", () => {
  livePanes = [shell(), shell({ pane: "p2" })];
  publish("agent-chat", "p1", chatSwitch);
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "chat"), true);
  assert.deepEqual(textOf("gh-x-agent-chat:chat-p1"), [chatSwitch[0].label]);
  assert.deepEqual(textOf("gh-x-agent-chat:terminal-p1"), [chatSwitch[1].label]);
  shownProps = { pane: "p2", terminal: "t1" };
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "chat", "p2"), false);
});

test("withdrawing a pane's controls takes them out of its header", () => {
  publish("agent-chat", "p1", chatSwitch);
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "chat"), true);
  store.set("glass.header.controls.agent-chat.p1", null);
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "chat"), false);
});

test("several publishers add controls to one pane without overwriting each other", () => {
  publish("agent-chat", "p1", chatSwitch);
  publish("notes", "p1", [{ id: "pin", icon: "mods/notes/pin.svg", tooltip: "Pin note", action: "pin" }]);
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "chat"), true);
  assert.equal(drawn("notes", "pin"), true);
  assert.equal(called("gh-from-agent-chat-p1", "id"), true);
  assert.equal(called("gh-from-notes-p1", "id"), true);
});

test("controls whose lease ran out are not drawn, so a stopped publisher leaves nothing behind", () => {
  publish("agent-chat", "p1", chatSwitch, Date.now() - 1);
  publish("notes", "p1", [{ id: "pin", label: "Pin" }]);
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "chat"), false);
  assert.equal(drawn("notes", "pin"), true);
});

test("the header redraws once the earliest shown lease runs out, and not before", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  publish("agent-chat", "p1", chatSwitch, 1_005_000);
  publish("notes", "p1", [{ id: "pin", label: "Pin" }], 1_009_000);
  draw();
  let notified = 0;
  const tick = () => timers[0]({ notify: () => notified++ });
  t.mock.timers.tick(4_999);
  tick();
  assert.equal(notified, 0);
  t.mock.timers.tick(1);
  tick();
  assert.equal(notified, 1);
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "chat"), false);
  assert.equal(drawn("notes", "pin"), true);
});

test("a header with no published controls never redraws on its timer", () => {
  const view = draw();
  assert.equal(view.expires, Infinity);
  let notified = 0;
  timers[0]({ notify: () => notified++ });
  assert.equal(notified, 0);
});

test("controls of a mod missing from the publisher list are not drawn", () => {
  store.set("glass.header.controls.ghost.p1", { expires: soon(), controls: chatSwitch });
  publish("agent-chat", "p1", chatSwitch);
  draw({ hovered: true });
  assert.equal(drawn("agent-chat", "chat"), true);
  assert.equal(drawn("ghost", "chat"), false);
  assert.equal(called("gh-from-ghost-p1", "id"), false);
});

test("a malformed entry or control is dropped, and the well-formed ones still show", () => {
  store.set(PUBLISHERS, ["bad-expiry", "bad-list", "../escape", "good"]);
  store.set("glass.header.controls.bad-expiry.p1", { controls: [{ id: "x", label: "X" }] });
  store.set("glass.header.controls.bad-list.p1", { expires: soon(), controls: { id: "x", label: "X" } });
  store.set("glass.header.controls.../escape.p1", { expires: soon(), controls: [{ id: "x", label: "X" }] });
  store.set("glass.header.controls.good.p1", { expires: soon(), controls: [
    { id: "nameless", icon: "mods/good/a.svg", action: "a" },
    { id: "empty", tooltip: "Nothing to draw" },
    { label: "No id" },
    { id: "ok", icon: "mods/good/b.svg", tooltip: "Fine", action: "b" },
  ] });
  draw({ hovered: true });
  for (const mod of ["bad-expiry", "bad-list", "../escape"]) assert.equal(drawn(mod, "x"), false, mod);
  assert.equal(drawn("good", "nameless"), false);
  assert.equal(drawn("good", "empty"), false);
  assert.equal(drawn("good", "ok"), true);
});

test("a publisher list that is not a list draws nothing", () => {
  store.set("glass.header.controls.agent-chat.p1", { expires: soon(), controls: chatSwitch });
  for (const names of ["agent-chat", 42, { 0: "agent-chat", length: 1 }, null]) {
    store.set(PUBLISHERS, names);
    assert.doesNotThrow(() => draw({ hovered: true }), JSON.stringify(names));
    assert.equal(drawn("agent-chat", "chat"), false, JSON.stringify(names));
    assert.equal(called("gh-close-p1", "id"), true, JSON.stringify(names));
  }
});

test("clicking a control hands the publisher its action for this pane through the shared store", () => {
  publish("agent-chat", "p1", chatSwitch);
  draw({ hovered: true });
  click("gh-x-agent-chat:terminal-p1");
  const first = store.get("glass.header.click.agent-chat.p1");
  assert.equal(first.pane, "p1");
  assert.equal(first.control, "terminal");
  assert.equal(first.action, "show-terminal");
  assert.equal(typeof first.at, "number");
  click("gh-x-agent-chat:terminal-p1");
  assert.notEqual(store.get("glass.header.click.agent-chat.p1").id, first.id);
  assert.deepEqual(commands, []);
});

test("a click goes only to the publisher that owns the control", () => {
  publish("agent-chat", "p1", chatSwitch);
  publish("notes", "p1", [{ id: "pin", label: "Pin", action: "pin" }]);
  draw({ hovered: true });
  click("gh-x-notes:pin-p1");
  assert.equal(store.get("glass.header.click.notes.p1").action, "pin");
  assert.equal(store.has("glass.header.click.agent-chat.p1"), false);
});

test("a control without an action is a mark: it takes no click and is no button", () => {
  publish("agent-chat", "p1", [{ id: "state", icon: "mods/agent-chat/dot.svg", label: "Waiting", tone: "blocked" }]);
  draw();
  assert.equal(drawn("agent-chat", "state"), true);
  assert.equal(globalThis.clicks.has("gh-x-agent-chat:state-p1"), false);
  assert.equal(called("gh-x-agent-chat:state-p1", "role"), false);
});

test("a published button has a name, a hover and a pressed state like the header's own buttons", () => {
  const pin = { id: "pin", icon: "mods/notes/pin.svg", tooltip: "Pin note", action: "pin" };
  publish("notes", "p1", [pin]);
  draw({ hovered: true });
  for (const id of ["gh-x-notes:pin-p1", "gh-close-p1"]) {
    assert.equal(called(id, "role"), true, id);
    assert.equal(called(id, "hover"), true, id);
    assert.equal(called(id, "active"), true, id);
    assert.equal(called(id, "tooltip"), true, id);
  }
  assert.equal(globalThis.labels.get("gh-x-notes:pin-p1"), pin.tooltip);
});

const colour = (method) => method === "bg" || method.includes("color");
const text = (method) => method.startsWith("text_") || method.startsWith("font_");
const declared = (id, state) => globalThis.styles.filter(([at, s]) => at === id && s === state).map(([, , method]) => method);
const look = (id, states = []) => new Map(["idle", ...states].flatMap((state) =>
  globalThis.styles.filter(([at, s]) => at === id && s === state).map(([, , method, args]) => [method, JSON.stringify(args)])));
const toggles = [
  { id: "a", icon: "mods/notes/pin.svg", tooltip: "Pin", action: "pin", on: true },
  { id: "b", icon: "mods/notes/pin.svg", tooltip: "Pin", action: "pin", on: false },
];

test("an icon-only on toggle shows its state by more than color, and hover and press keep it", () => {
  publish("notes", "p1", toggles);
  draw({ hovered: true });
  const on = new Set(declared("gh-x-notes:a-p1", "idle").filter((m) => !colour(m) && !text(m)));
  const off = new Set(declared("gh-x-notes:b-p1", "idle").filter((m) => !colour(m) && !text(m)));
  assert.notDeepEqual(on, off);
  for (const state of ["hover", "active"]) {
    assert.ok(declared("gh-x-notes:a-p1", state).length > 0, state);
    assert.deepEqual(declared("gh-x-notes:a-p1", state).filter((m) => !colour(m)), [], state);
  }
  assert.notEqual(globalThis.labels.get("gh-x-notes:a-p1"), globalThis.labels.get("gh-x-notes:b-p1"));
});

test("a pressed control looks different from an idle on toggle", () => {
  publish("notes", "p1", toggles);
  draw({ hovered: true });
  assert.notDeepEqual(look("gh-x-notes:a-p1", ["active"]), look("gh-x-notes:a-p1"));
});

test("clicks on different panes keep their own records, so one never replaces the other", () => {
  livePanes = [shell(), shell({ pane: "p2" })];
  publish("agent-chat", "p1", chatSwitch);
  publish("agent-chat", "p2", chatSwitch);
  draw({ hovered: true });
  click("gh-x-agent-chat:terminal-p1");
  shownProps = { pane: "p2", terminal: "t1" };
  draw({ hovered: true });
  click("gh-x-agent-chat:chat-p2");
  assert.equal(store.get("glass.header.click.agent-chat.p1").control, "terminal");
  assert.equal(store.get("glass.header.click.agent-chat.p1").pane, "p1");
  assert.equal(store.get("glass.header.click.agent-chat.p2").control, "chat");
  assert.equal(store.get("glass.header.click.agent-chat.p2").pane, "p2");
});

test("a later control with an id already used is dropped, and the first one keeps the id", () => {
  publish("notes", "p1", [{ id: "pin", label: "First", action: "first" }, { id: "pin", label: "Second", action: "second" }]);
  draw({ hovered: true });
  assert.equal(globalThis.calls.filter(([at, k]) => at === "gh-x-notes:pin-p1" && k === "id").length, 1);
  click("gh-x-notes:pin-p1");
  assert.equal(store.get("glass.header.click.notes.p1").action, "first");
});

test("a dropped control does not hold its id, so a later valid control with that id is drawn", () => {
  publish("notes", "p1", [{ id: "pin", action: "broken" }, { id: "pin", label: "Pin", action: "pin" }]);
  draw({ hovered: true });
  assert.equal(drawn("notes", "pin"), true);
  click("gh-x-notes:pin-p1");
  assert.equal(store.get("glass.header.click.notes.p1").action, "pin");
});

test("a publisher named twice in the list draws its group once", () => {
  store.set(PUBLISHERS, ["notes", "notes"]);
  store.set("glass.header.controls.notes.p1", { expires: soon(), controls: [{ id: "pin", label: "Pin" }] });
  draw();
  assert.equal(globalThis.calls.filter(([at, k]) => at === "gh-from-notes-p1" && k === "id").length, 1);
  assert.equal(globalThis.calls.filter(([at, k]) => at === "gh-x-notes:pin-p1" && k === "id").length, 1);
});

test("an entry whose expires is not a finite number is dropped", () => {
  const bad = { text: String(soon()), nan: NaN, endless: Infinity, missing: undefined, nothing: null };
  store.set(PUBLISHERS, [...Object.keys(bad), "good"]);
  for (const [mod, expires] of Object.entries(bad)) store.set(`glass.header.controls.${mod}.p1`, { expires, controls: [{ id: "x", label: "X" }] });
  store.set("glass.header.controls.good.p1", { expires: soon(), controls: [{ id: "x", label: "X" }] });
  draw();
  for (const mod of Object.keys(bad)) assert.equal(drawn(mod, "x"), false, mod);
  assert.equal(drawn("good", "x"), true);
});

test("names in the publisher list that are not strings are skipped, and the rest still draw", () => {
  store.set(PUBLISHERS, [42, null, { name: "notes" }, ["notes"], true, "notes"]);
  store.set("glass.header.controls.42.p1", { expires: soon(), controls: [{ id: "x", label: "X" }] });
  store.set("glass.header.controls.notes.p1", { expires: soon(), controls: [{ id: "pin", label: "Pin" }] });
  draw();
  assert.equal(drawn("42", "x"), false);
  assert.equal(drawn("notes", "pin"), true);
});

test("a header whose pane is not shown does not redraw when its lease runs out", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [shell(), shell({ pane: "p2" })];
  publish("agent-chat", "p1", chatSwitch, 1_005_000);
  draw();
  let notified = 0;
  const tick = () => timers.at(-1)({ notify: () => notified++ });
  t.mock.timers.tick(5_000);
  liveSpaces = [{ id: "s1", active: true, tabs: [{ id: "a1", active: false, zoomed: false }, { id: "a2", active: true, zoomed: false }] }];
  tick();
  liveSpaces = [{ id: "s1", active: false, tabs: [{ id: "a1", active: true, zoomed: false }] }, { id: "s2", active: true, tabs: [] }];
  tick();
  livePanes = [shell(), shell({ pane: "p2", zoomed: true })];
  liveSpaces = [{ id: "s1", active: true, tabs: [{ id: "a1", active: true, zoomed: true }] }];
  tick();
  assert.equal(notified, 0);
  livePanes = [shell({ zoomed: true }), shell({ pane: "p2" })];
  tick();
  assert.equal(notified, 1);
});

test("a header whose pane is gone from panes() when its lease runs out neither redraws nor throws", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  publish("agent-chat", "p1", chatSwitch, 1_005_000);
  const view = draw();
  assert.equal(view.expires, 1_005_000);
  livePanes = [];
  t.mock.timers.tick(5_000);
  let notified = 0;
  assert.doesNotThrow(() => timers.at(-1)({ notify: () => notified++ }));
  assert.equal(notified, 0);
});

const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const readmeExample = async (heading = "Example publisher") => {
  const code = readme.split(`\n### ${heading}\n`)[1].match(/```js\n([\s\S]*?)```/)[1];
  return (await import(`data:text/javascript,${encodeURIComponent(code)}`)).default;
};
const copyOf = (Example, pane) => {
  shownProps = { pane, terminal: null };
  const view = new Example();
  const ticks = [];
  view.init(null, { timer: { every: (_ms, tick) => ticks.push(tick) } });
  const as = (fn) => { shownProps = { pane, terminal: null }; return fn(); };
  return {
    view,
    tick: () => as(() => ticks.forEach((tick) => tick())),
    render: () => as(async () => {
      const tasks = [];
      view.render({ spawn: (task) => tasks.push(task({ notify() {} })) });
      await Promise.all(tasks);
    }),
    close: () => as(() => view.close()),
  };
};
const REFERENCE = [{ id: "on", label: "On", action: "ref", on: true }, { id: "off", label: "Off", action: "ref", on: false }];
const header = (pane) => {
  shownProps = { pane, terminal: null };
  publish("ref", pane, REFERENCE);
  draw({ hovered: true });
};
const shape = (id) => [...new Set(declared(id, "idle"))].sort().join();
const isOn = (id, pane = "p1") => {
  const [on, off, it] = [shape(`gh-x-ref:on-${pane}`), shape(`gh-x-ref:off-${pane}`), shape(id)];
  assert.notEqual(on, off);
  assert.ok(it === on || it === off, `${id} is drawn neither as an on toggle nor as an off toggle`);
  return it === on;
};
const hideTab = () => { liveSpaces = [{ id: "s1", active: true, tabs: [{ id: "a1", active: false, zoomed: false }, { id: "a2", active: true, zoomed: false }] }]; };
const showTab = () => { liveSpaces = [{ id: "s1", active: true, tabs: [{ id: "a1", active: true, zoomed: false }, { id: "a2", active: false, zoomed: false }] }]; };

test("the README's example publisher round-trips through the header: publish, click, new state, withdraw", async () => {
  const copy = copyOf(await readmeExample(), "p1");
  await copy.render();
  header("p1");
  assert.equal(drawn("my-chat", "chat"), true);
  assert.equal(isOn("gh-x-my-chat:chat-p1"), true);
  assert.equal(isOn("gh-x-my-chat:terminal-p1"), false);
  click("gh-x-my-chat:terminal-p1");
  await copy.render();
  header("p1");
  assert.equal(isOn("gh-x-my-chat:terminal-p1"), true);
  assert.equal(isOn("gh-x-my-chat:chat-p1"), false);
  await copy.close();
  header("p1");
  assert.equal(drawn("my-chat", "chat"), false);
});

test("the README's example renews only while its pane is shown, and publishes again as soon as it shows", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [shell(), shell({ pane: "p2", tab: "a2" })];
  const copy = copyOf(await readmeExample(), "p1");
  await copy.render();
  writes = [];
  copy.tick();
  assert.ok(writes.includes("glass.header.controls.my-chat.p1"));
  hideTab();
  writes = [];
  t.mock.timers.tick(40_000);
  copy.tick();
  await copy.render();
  assert.deepEqual(writes, []);
  livePanes = [shell({ zoomed: false }), shell({ pane: "p2", zoomed: true })];
  liveSpaces = [{ id: "s1", active: true, tabs: [{ id: "a1", active: true, zoomed: true }] }];
  copy.tick();
  assert.deepEqual(writes, []);
  showTab();
  livePanes = [shell(), shell({ pane: "p2", tab: "a2" })];
  await copy.render();
  assert.ok(writes.includes("glass.header.controls.my-chat.p1"));
  assert.ok(store.get("glass.header.controls.my-chat.p1").expires > Date.now());
  shownProps = { pane: "p1", terminal: "t1" };
  draw({ hovered: true });
  assert.equal(drawn("my-chat", "chat"), true);
});

test("the README's example clears the entries of a pane that closed without calling close()", async () => {
  const Example = await readmeExample();
  livePanes = [shell(), shell({ pane: "p2" })];
  const first = copyOf(Example, "p1");
  const second = copyOf(Example, "p2");
  await first.render();
  await second.render();
  header("p1");
  click("gh-x-my-chat:terminal-p1");
  assert.ok(store.get("glass.header.controls.my-chat.p1"));
  assert.ok(store.get("glass.header.click.my-chat.p1"));
  assert.ok(store.get("my-chat.header-panes").includes("p1"));
  livePanes = [shell({ pane: "p2" })];
  second.tick();
  assert.equal(store.get("glass.header.controls.my-chat.p1"), null);
  assert.equal(store.get("glass.header.click.my-chat.p1"), null);
  assert.deepEqual(store.get("my-chat.header-panes"), ["p2"]);
  assert.ok(store.get("glass.header.controls.my-chat.p2"));
});

test("the README's example pauses renewal while the window is not visible, and publishes fresh when it is visible again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const copy = copyOf(await readmeExample(), "p1");
  await copy.render();
  for (const away of [{ visible: false }, null]) {
    liveWindow = away;
    writes = [];
    t.mock.timers.tick(40_000);
    copy.tick();
    assert.deepEqual(writes, []);
    header("p1");
    assert.equal(drawn("my-chat", "chat"), false);
  }
  liveWindow = { visible: true };
  await copy.render();
  assert.ok(writes.includes("glass.header.controls.my-chat.p1"));
  header("p1");
  assert.equal(drawn("my-chat", "chat"), true);
});

const housekeeping = (Example) => {
  const cx = { notified: 0, notify() { cx.notified++; } };
  shownProps = { housekeeping: true };
  const view = new Example();
  const ticks = [];
  view.init(shownProps, { timer: { every: (_ms, tick) => ticks.push(tick) } });
  return {
    cx,
    tick: () => { shownProps = { housekeeping: true }; ticks.forEach((tick) => tick(cx)); },
    close: () => { shownProps = { housekeeping: true }; return view.close(); },
  };
};
const blockExample = () => readmeExample("Example publisher with no pane of its own");
const myChat = (pane, tab) => chat({ pane, tab, mod: "my-chat", title: "my-chat" });

test("the README's copy with no pane publishes on its tick for each shown pane of its mod, and for no other", async () => {
  livePanes = [shell(), myChat("c1", "a1"), myChat("c2", "a2")];
  const copy = housekeeping(await blockExample());
  copy.tick();
  assert.ok(store.get("glass.header.controls.my-chat.c1"));
  assert.equal(store.has("glass.header.controls.my-chat.c2"), false);
  assert.equal(store.has("glass.header.controls.my-chat.p1"), false);
  assert.deepEqual(store.get("my-chat.header-panes"), ["c1"]);
  header("c1");
  assert.equal(drawn("my-chat", "chat", "c1"), true);
  assert.equal(copy.cx.notified, 0);
});

test("the README's copy with no pane publishes a pane on the tick after it shows, renews only shown panes, and an idle tick writes nothing", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [myChat("c1", "a1"), myChat("c2", "a2")];
  const copy = housekeeping(await blockExample());
  copy.tick();
  writes = [];
  t.mock.timers.tick(5_000);
  copy.tick();
  assert.deepEqual(writes, []);
  hideTab();
  copy.tick();
  assert.ok(writes.includes("glass.header.controls.my-chat.c2"));
  assert.equal(writes.includes("glass.header.controls.my-chat.c1"), false);
  writes = [];
  t.mock.timers.tick(5_000);
  copy.tick();
  assert.ok(writes.includes("glass.header.controls.my-chat.c2"));
  assert.equal(writes.includes("glass.header.controls.my-chat.c1"), false);
  assert.equal(copy.cx.notified, 0);
});

test("the README's copy with no pane hands each click back on its tick, and ignores the record left from before it started", async () => {
  livePanes = [myChat("c1", "a1"), myChat("c2", "a1")];
  store.set("glass.header.click.my-chat.c1", { id: "old", pane: "c1", control: "terminal", action: "show-terminal", at: 1 });
  const copy = housekeeping(await blockExample());
  copy.tick();
  header("c1");
  assert.equal(isOn("gh-x-my-chat:chat-c1", "c1"), true);
  click("gh-x-my-chat:terminal-c1");
  copy.tick();
  header("c1");
  assert.equal(isOn("gh-x-my-chat:terminal-c1", "c1"), true);
  assert.equal(isOn("gh-x-my-chat:chat-c1", "c1"), false);
  header("c2");
  assert.equal(isOn("gh-x-my-chat:chat-c2", "c2"), true);
});

test("the README's copy with no pane acts on the first click on a pane that had no click record when it first met the pane", async () => {
  livePanes = [myChat("c1", "a1"), myChat("c2", "a1")];
  const copy = housekeeping(await blockExample());
  copy.tick();
  assert.equal(store.has("glass.header.click.my-chat.c2"), false);
  header("c2");
  click("gh-x-my-chat:terminal-c2");
  copy.tick();
  header("c2");
  assert.equal(isOn("gh-x-my-chat:terminal-c2", "c2"), true);
  assert.equal(isOn("gh-x-my-chat:chat-c2", "c2"), false);
});

test("the README's copy with no pane sweeps a gone pane: its controls, its click record and its place in the pane list", async () => {
  livePanes = [myChat("c1", "a1"), myChat("c2", "a1")];
  const copy = housekeeping(await blockExample());
  copy.tick();
  header("c2");
  click("gh-x-my-chat:terminal-c2");
  copy.tick();
  assert.ok(store.get("glass.header.click.my-chat.c2"));
  livePanes = [myChat("c1", "a1")];
  copy.tick();
  assert.equal(store.get("glass.header.controls.my-chat.c2"), null);
  assert.equal(store.get("glass.header.click.my-chat.c2"), null);
  assert.deepEqual(store.get("my-chat.header-panes"), ["c1"]);
  assert.ok(store.get("glass.header.controls.my-chat.c1"));
});

test("the README's copy with no pane pauses renewal while the window is not visible, and publishes fresh on the tick after it is visible again", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [myChat("c1", "a1")];
  const copy = housekeeping(await blockExample());
  copy.tick();
  for (const away of [{ visible: false }, null]) {
    liveWindow = away;
    writes = [];
    t.mock.timers.tick(40_000);
    copy.tick();
    assert.deepEqual(writes, []);
    header("c1");
    assert.equal(drawn("my-chat", "chat", "c1"), false);
  }
  liveWindow = { visible: true };
  copy.tick();
  assert.ok(writes.includes("glass.header.controls.my-chat.c1"));
  header("c1");
  assert.equal(drawn("my-chat", "chat", "c1"), true);
});

test("the README's copy with no pane withdraws every pane it published for when it closes", async () => {
  livePanes = [myChat("c1", "a1"), myChat("c2", "a1")];
  const copy = housekeeping(await blockExample());
  copy.tick();
  await copy.close();
  assert.equal(store.get("glass.header.controls.my-chat.c1"), null);
  assert.equal(store.get("glass.header.controls.my-chat.c2"), null);
});
