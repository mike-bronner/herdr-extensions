import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { readFileSync } from "node:fs";

const element = `
const make = () => {
  let id = null;
  const seen = { hidden: false };
  const el = new Proxy(function () {}, {
    get: (_t, k) => {
      if (k === "then") return undefined;
      return (...args) => {
        if (k === "id") { id = args[0]; globalThis.ids.push(id); }
        if (k === "when") return args[0] ? args[1](el) : el;
        if (k === "child" && (typeof args[0] === "string" || typeof args[0] === "number")) globalThis.drawn.push([id, String(args[0]), seen]);
        if (k === "invisible") seen.hidden = true;
        if (["w", "h", "px", "size", "min_w", "max_w", "flex_none", "flex_1", "h_full", "overflow_hidden", "relative", "absolute", "top_0", "bottom_0", "right_0", "text_size", "font_semibold", "truncate"].includes(k)) globalThis.sizes.push([id, k, ...args]);
        if (k === "on_click") globalThis.clicks.set(id, args[0]);
        if (k === "on_hover") globalThis.hovers.set(id, args[0]);
        if (k === "on_size_change") globalThis.sizers.set(id, args[0]);
        if (k === "transition") globalThis.motion.push([id, ...args]);
        if (["bg", "font_medium", "border_t", "border_b", "invisible", "hover", "tab_index", "tab_stop", "tooltip", "accessibility_label", "role", "aria_selected"].includes(k)) globalThis.styles.push([id, k, ...args]);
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
  herdr: ["checking", "focused", "home", "layout", "nextCommand", "notify", "openOverlay", "panes", "props", "run", "setShared", "settings", "shared", "theme"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { CONTINUE_SIZE, default: Pane, continueChat, terminalChat, toggle } = await import("../mods/agent-chat-pane/main.js");
const { localTerminal, newChat, nextView, pairOf, shownOf, switchCommand, withChat } = await import("../mods/agent-chat-pane/pair.js");

const claude = { name: "Claude Code", agent: true, icon: "icons/claude.svg", tint: false };
const term = (extra = {}) => ({ pane: "p1", terminal: "t1", tab: "tab1", title: "claude", name: null, cwd: "/home/me/work", status: "working", program: claude, focused: false, zoomed: false, ...extra });
const chat = (extra = {}) => ({ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", title: "agent-chat", name: null, focused: false, zoomed: false, ...extra });
const plain = (extra = {}) => ({ pane: "p2", terminal: "t2", tab: "tab1", title: "zsh", name: null, cwd: "/home/me", status: null, program: { name: "zsh", shell: true }, focused: false, zoomed: false, ...extra });

let livePanes, store, commands, focusedNow, shownProps, waiting, checkingNow, position, appSettings, notes, overlays, overlayRefusal;

beforeEach(() => {
  livePanes = [term(), chat(), plain()];
  store = { "agent-chat.panes": { t1: ["chat1"] } };
  commands = [];
  focusedNow = { pane: "p1", terminal: "t1" };
  shownProps = { pane: "p1", terminal: "t1" };
  waiting = [];
  checkingNow = false;
  position = "top";
  appSettings = {};
  notes = [];
  overlays = [];
  overlayRefusal = null;
  globalThis.host = {
    openOverlay: (spec) => {
      if (overlayRefusal) throw overlayRefusal;
      overlays.push(spec);
      return "ov-1";
    },
    checking: () => checkingNow,
    focused: () => focusedNow,
    home: () => "/home/me",
    layout: () => ({ type: "row", children: [{ type: "block", content: { tab: "active", pane: { header: { position } } } }] }),
    nextCommand: () => new Promise((resolve) => waiting.push(resolve)),
    notify: (n) => { notes.push(n); return "n"; },
    panes: () => livePanes.map((p) => ({ ...p })),
    props: () => shownProps,
    settings: () => appSettings,
    run: (name, args) => { commands.push([name, args]); return null; },
    setShared: (key, value) => { store[key] = value; return null; },
    shared: (key) => store[key],
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
  };
});

function context() {
  const cx = { notified: 0, stopped: 0, sleep: (ms = 0) => new Promise((r) => setTimeout(r, ms)), notify() { cx.notified += 1; }, stop_propagation() { cx.stopped += 1; }, spawn(body) { return Promise.resolve().then(() => body(cx)); } };
  return cx;
}

function paint(view, pane) {
  shownProps = { pane };
  globalThis.drawn = [];
  globalThis.sizes = [];
  globalThis.styles = [];
  globalThis.icons = [];
  globalThis.ids = [];
  globalThis.motion = [];
  globalThis.clicks = new Map();
  globalThis.hovers = new Map();
  globalThis.sizers = new Map();
  view.render(context());
  return { texts: globalThis.drawn.filter(([, , seen]) => !seen.hidden).map(([, text]) => text), drawn: globalThis.drawn, sizes: globalThis.sizes, clicks: globalThis.clicks, icons: globalThis.icons, ids: globalThis.ids, styles: globalThis.styles, motion: globalThis.motion, sizers: globalThis.sizers, view };
}

function draw(pane, { hovered = false, measured = null } = {}) {
  shownProps = { pane };
  const view = new Pane();
  view.init(shownProps, context());
  view.hovered = hovered;
  const first = paint(view, pane);
  if (measured === null) return first;
  first.sizers.get(`ph-tools-${pane}`)({ width: measured, height: 20 }, context());
  return paint(view, pane);
}

const marked = (id) => globalThis.styles.some(([at, k, value]) => at === id && k === "aria_selected" && value === true);
const said = (id, kind) => globalThis.styles.filter(([at, k]) => at === id && k === kind).map(([, , value]) => value);
const click = (clicks, id) => {
  const cx = context();
  clicks.get(id)({}, cx);
  return cx;
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const until = async (check) => {
  for (let i = 0; i < 300 && !check(); i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.ok(check(), "timed out");
};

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
  assert.deepEqual(marks(icons), []);
  click(clicks, "pane-head-p2");
  assert.deepEqual(commands, [["pane.focus", { pane: "p2" }]]);
  const hover = draw("p2", { hovered: true });
  assert.deepEqual(hover.icons, ["mods/agent-chat-pane/split-right.svg", "mods/agent-chat-pane/split-down.svg", "mods/agent-chat-pane/zoom.svg", "mods/agent-chat-pane/close.svg"]);
  commands = [];
  for (const id of ["ph-r-p2", "ph-d-p2", "ph-z-p2", "ph-x-p2"]) assert.equal(click(hover.clicks, id).stopped, 1, id);
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p2" }], ["pane.split", { direction: "down", pane: "p2" }], ["pane.zoom", { pane: "p2" }], ["pane.close", { pane: "p2" }]]);
  assert.ok(!["ph-views-p2", "ph-terminal-p2", "ph-chat-p2", "ph-latest-p2"].some((id) => hover.ids.includes(id)), "no switch and no Latest");
  livePanes = [plain({ zoomed: true, status: "done", name: "build" })];
  const zoomed = draw("p2", { hovered: true });
  assert.deepEqual(zoomed.texts, ["build", "~"]);
  assert.ok(zoomed.icons.includes("mods/agent-chat-pane/unzoom.svg"));
  assert.deepEqual(draw("gone").texts, [], "a pane the app no longer lists draws nothing");
});

const TOOLS = ["r", "d", "z", "x"];
const marks = (icons) => icons.filter((path) => !path.startsWith("mods/agent-chat-pane/"));
const hidden = (styles, id) => styles.some(([at, k]) => at === id && k === "invisible");
const inert = (pane) => {
  for (const id of controls(pane)) {
    assert.equal(globalThis.clicks.has(id), false, `${id} takes no click while closed`);
    for (const kind of ["tooltip", "accessibility_label", "role", "aria_selected", "hover"]) assert.deepEqual(said(id, kind), [], `${id}: no ${kind} while closed`);
  }
};

const CONTROLS = { p1: ["views", "terminal", "chat", ...TOOLS], chat1: ["latest", "views", "terminal", "chat", ...TOOLS], p2: TOOLS };
const controls = (pane) => CONTROLS[pane].map((k) => `ph-${k}-${pane}`);
const PANES = ["p1", "chat1", "p2"];
const STATUSES = ["working", "blocked", "done", "idle", null];
const sizing = (sizes, id) => sizes.filter(([at]) => at === id).map(([, ...call]) => call);
const width = (sizes, id) => sizing(sizes, id).filter(([k]) => k === "w").map(([, value]) => value);
const has = (sizes, id, kind) => sizing(sizes, id).some(([k]) => k === kind);
const MARK = { working: "spinner", blocked: "badge", done: "dot" };
const markOf = (pane, { ids, icons }) => [
  ...(marks(icons).includes("mods/workspace-chrome/spinner.svg") ? ["spinner"] : []),
  ...(ids.includes(`ph-badge-${pane}`) ? ["badge"] : []),
  ...(ids.includes(`ph-dot-${pane}`) ? ["dot"] : []),
];

test("the hover controls are the same elements in the same order whether or not the header is hovered", () => {
  for (const pane of PANES) {
    const rest = draw(pane, { measured: 120 });
    const hover = draw(pane, { hovered: true, measured: 120 });
    assert.deepEqual(rest.ids, hover.ids, `${pane}: the same elements in the same order`);
    assert.deepEqual(rest.drawn, hover.drawn, `${pane}: the same texts`);
    assert.deepEqual(rest.icons, hover.icons, `${pane}: the same icons`);
    const order = controls(pane).map((id) => rest.ids.indexOf(id));
    assert.ok(order.every((at, i) => at > rest.ids.indexOf(`ph-tools-${pane}`) && (i === 0 || at > order[i - 1])), `${pane}: Latest, the switch, then split, zoom and close, all in the one group`);
  }
});

test("the status mark sits before the controls' reveal at the end of every header, and the controls come last", () => {
  for (const status of ["working", "blocked", "done"]) {
    livePanes = [term({ status }), chat(), plain({ status })];
    for (const pane of PANES) {
      const { ids, icons } = draw(pane);
      const end = ids.indexOf(`ph-end-${pane}`);
      const reveal = ids.indexOf(`ph-reveal-${pane}`);
      assert.ok(ids.indexOf(`ph-name-${pane}`) < end, `${pane}, ${status}: the name before the end group`);
      assert.deepEqual(markOf(pane, { ids, icons }), [MARK[status]], `${pane}, ${status}: one mark`);
      if (status !== "working") {
        const at = ids.indexOf(`ph-${MARK[status]}-${pane}`);
        assert.ok(end < at && at < reveal, `${pane}, ${status}: the mark is in the end group, before the reveal`);
      }
      assert.equal(ids[reveal + 1], `ph-tools-${pane}`, `${pane}, ${status}: the controls group comes straight after the reveal`);
      assert.ok(controls(pane).every((id) => ids.indexOf(id) > reveal), `${pane}, ${status}: every control comes after the mark, last in the header`);
    }
  }
  livePanes = [plain({ status: "working" })];
  const working = draw("p2");
  assert.ok(working.icons.indexOf("mods/workspace-chrome/spinner.svg") < working.icons.indexOf("mods/agent-chat-pane/split-right.svg"), "the spinner comes before the controls");
});

test("with the pointer off the header the reveal takes no width, so the status mark rests at the right edge", () => {
  for (const status of STATUSES) {
    livePanes = [term({ status }), chat(), plain({ status })];
    for (const pane of PANES) {
      const { sizes, styles } = draw(pane, { measured: 120 });
      assert.deepEqual(width(sizes, `ph-reveal-${pane}`), [0], `${pane}, ${status}: no width at rest`);
      assert.ok(has(sizes, `ph-reveal-${pane}`, "overflow_hidden"), `${pane}, ${status}: the reveal clips the controls it hides`);
      assert.equal(hidden(styles, `ph-tools-${pane}`), false, `${pane}, ${status}: the clip alone hides the controls, so they stay measured`);
      inert(pane);
    }
  }
});

test("on hover the reveal opens to the controls' measured width through a native width transition, and closes the same way", () => {
  for (const pane of PANES) {
    const rest = draw(pane, { measured: 120 });
    const hover = draw(pane, { hovered: true, measured: 120 });
    assert.deepEqual(width(hover.sizes, `ph-reveal-${pane}`), [120], `${pane}: as wide as the controls on hover`);
    for (const [label, drawn] of [["at rest", rest], ["on hover", hover]]) {
      const motion = drawn.motion.filter(([id]) => id === `ph-reveal-${pane}`);
      assert.deepEqual(motion.map(([, property]) => property), ["width"], `${pane}, ${label}: the reveal's width moves natively`);
      assert.ok(motion.every(([, , policy]) => policy !== undefined), `${pane}, ${label}: with a policy`);
    }
  }
  const view = draw("p1", { measured: 120 }).view;
  view.hovered = true;
  assert.deepEqual(width(paint(view, "p1").sizes, "ph-reveal-p1"), [120], "the pointer enters: open");
  view.hovered = false;
  assert.deepEqual(width(paint(view, "p1").sizes, "ph-reveal-p1"), [0], "the pointer leaves: closed again");
});

test("the reveal opens to the controls' width in script pixels, so it fits them at any app zoom", () => {
  appSettings = { zoom: 2 };
  assert.deepEqual(width(draw("p1", { hovered: true, measured: 200 }).sizes, "ph-reveal-p1"), [100], "zoom 2");
  appSettings = { zoom: 0.5 };
  assert.deepEqual(width(draw("p1", { hovered: true, measured: 200 }).sizes, "ph-reveal-p1"), [400], "zoom 0.5");
  for (const unset of [{}, null, { zoom: "big" }, { zoom: 0 }]) {
    appSettings = unset;
    assert.deepEqual(width(draw("p1", { hovered: true, measured: 200 }).sizes, "ph-reveal-p1"), [200], `zoom unset: ${JSON.stringify(unset)}`);
  }
});

test("the reveal follows the controls' measured width, redraws only when it changes, and opens to nothing before it is measured", () => {
  const first = draw("p1", { hovered: true });
  assert.deepEqual(width(first.sizes, "ph-reveal-p1"), [0], "nothing measured yet");
  const measure = first.sizers.get("ph-tools-p1");
  const cx = context();
  measure({ width: 90, height: 20 }, cx);
  assert.equal(cx.notified, 1, "a new width redraws");
  measure({ width: 90, height: 20 }, cx);
  assert.equal(cx.notified, 1, "the same width does not");
  assert.deepEqual(width(paint(first.view, "p1").sizes, "ph-reveal-p1"), [90]);
  measure({ width: 140, height: 20 }, cx);
  assert.equal(cx.notified, 2);
  assert.deepEqual(width(paint(first.view, "p1").sizes, "ph-reveal-p1"), [140]);
});

test("the controls are anchored to the right edge inside the reveal, the same way in every status, so only the mark moves", () => {
  for (const pane of PANES) {
    const seen = STATUSES.flatMap((status) => {
      livePanes = [term({ status }), chat(), plain({ status })];
      return [false, true].map((hovered) => {
        const { sizes, ids } = draw(pane, { hovered, measured: 120 });
        const tools = sizing(sizes, `ph-tools-${pane}`);
        assert.ok(["absolute", "right_0"].every((k) => tools.some(([at]) => at === k)), `${pane}, ${status}: pinned to the reveal's right edge`);
        assert.ok(has(sizes, `ph-reveal-${pane}`, "relative"), `${pane}, ${status}: the reveal anchors them`);
        return { tools, reveal: width(sizes, `ph-reveal-${pane}`), from: ids.slice(ids.indexOf(`ph-reveal-${pane}`)), hovered };
      });
    });
    for (const one of seen) {
      const same = seen.find((other) => other.hovered === one.hovered);
      assert.deepEqual(one, same, `${pane}: the controls and the reveal do not depend on the status`);
    }
  }
});

test("each status draws its own mark, and no status draws a hidden one", () => {
  for (const pane of PANES) {
    for (const status of STATUSES) {
      livePanes = [term({ status }), chat(), plain({ status })];
      const { ids, icons, texts, drawn, styles } = draw(pane);
      assert.deepEqual(markOf(pane, { ids, icons }), MARK[status] ? [MARK[status]] : [], `${pane}, ${status}`);
      assert.equal(texts.includes("Needs you"), status === "blocked", `${pane}, ${status}: Needs you reads only when blocked`);
      assert.equal(drawn.some(([, text]) => text === "Needs you"), status === "blocked", `${pane}, ${status}: no hidden badge`);
      assert.equal(hidden(styles, `ph-badge-${pane}`), false, `${pane}, ${status}`);
      for (const kind of ["role", "accessibility_label", "tooltip"]) assert.deepEqual(said(`ph-badge-${pane}`, kind), [], `${pane}, ${status}: the badge announces nothing`);
    }
  }
});

test("on a narrow pane the folder gives way first, then the name, while the mark and the shown controls keep their size", () => {
  for (const pane of PANES) {
    const { sizes, ids } = draw(pane, { hovered: true, measured: 120 });
    const name = sizing(sizes, `ph-name-${pane}`);
    assert.ok(!name.some(([k]) => k === "flex_none"), `${pane}: the name may shrink`);
    assert.ok(name.some(([k, v]) => k === "min_w" && v === 0), `${pane}: down to nothing`);
    assert.ok(name.some(([k]) => k === "truncate"), `${pane}: with an ellipsis`);
    const folder = sizing(sizes, null);
    assert.ok(["flex_1", "truncate"].every((kind) => folder.some(([k]) => k === kind)), `${pane}: the folder takes only what is left, with an ellipsis`);
    assert.ok(!name.some(([k]) => k === "flex_1"), `${pane}: the name does not grow into the folder's space`);
    for (const id of [`ph-end-${pane}`, `ph-reveal-${pane}`]) assert.ok(has(sizes, id, "flex_none"), `${id} keeps its size`);
    assert.ok(ids.indexOf(`ph-end-${pane}`) > ids.indexOf(`ph-name-${pane}`));
  }
  livePanes = [term({ status: "blocked" }), chat(), plain({ status: "blocked" })];
  for (const pane of PANES) assert.ok(has(draw(pane).sizes, `ph-badge-${pane}`, "flex_none"), `${pane}: the badge keeps its size`);
});

test("while the header is not hovered every hover control is clipped to no width, takes no click, has no tooltip, announces nothing and is no tab stop", () => {
  for (const pane of ["p1", "chat1", "p2"]) {
    const rest = draw(pane, { measured: 120 });
    assert.deepEqual(width(rest.sizes, `ph-reveal-${pane}`), [0], `${pane}: no width at rest`);
    for (const id of controls(pane)) {
      assert.ok(rest.ids.includes(id), id);
      assert.equal(rest.clicks.has(id), false, `${id} takes no click at rest`);
      for (const kind of ["tooltip", "accessibility_label", "role", "aria_selected"]) assert.deepEqual(said(id, kind), [], `${id}: no ${kind} at rest`);
    }
    assert.ok(!rest.styles.some(([, k]) => k === "tab_index" || k === "tab_stop"), `${pane}: no tab stop`);
  }
});

test("on hover the controls show and act: split, zoom and close run their command, the switch shows the chosen pane, Latest jumps", () => {
  for (const pane of ["p1", "chat1", "p2"]) {
    const hover = draw(pane, { hovered: true, measured: 120 });
    assert.deepEqual(width(hover.sizes, `ph-reveal-${pane}`), [120], `${pane}: shown on hover`);
    commands = [];
    for (const id of TOOLS.map((k) => `ph-${k}-${pane}`)) assert.equal(click(hover.clicks, id).stopped, 1, id);
    assert.deepEqual(commands.map(([name]) => name), ["pane.split", "pane.split", "pane.zoom", "pane.close"], pane);
    assert.ok(commands.every(([, args]) => args.pane === pane), pane);
  }
  const chatHover = draw("chat1", { hovered: true });
  delete store["agent-chat.latest"];
  assert.equal(click(chatHover.clicks, "ph-latest-chat1").stopped, 1);
  assert.equal(store["agent-chat.latest"].pane, "chat1");
});

test("the switch and Latest are icons with a tooltip and an accessible name, and the switch announces which pane is shown", () => {
  livePanes = [term({ zoomed: true, focused: true }), chat(), plain()];
  const terminal = draw("p1", { hovered: true });
  assert.ok(terminal.icons.includes("mods/agent-chat-pane/terminal.svg") && terminal.icons.includes("mods/agent-chat-pane/message-square.svg"));
  for (const [id, name] of [["ph-terminal-p1", "Show terminal"], ["ph-chat-p1", "Show chat"]]) {
    assert.deepEqual(said(id, "tooltip"), [name], id);
    assert.deepEqual(said(id, "accessibility_label"), [name], id);
    assert.deepEqual(said(id, "role"), ["tab"], id);
  }
  assert.deepEqual(said("ph-views-p1", "role"), ["tab_list"]);
  assert.ok(marked("ph-terminal-p1") && !marked("ph-chat-p1"), "the shown terminal is the current one");
  const chatHead = draw("chat1", { hovered: true });
  assert.ok(chatHead.icons.includes("mods/agent-chat-pane/arrow-down.svg"));
  assert.deepEqual(said("ph-latest-chat1", "tooltip"), ["Jump to latest"]);
  assert.deepEqual(said("ph-latest-chat1", "accessibility_label"), ["Jump to latest"]);
  assert.deepEqual(said("ph-latest-chat1", "role"), ["button"]);
  for (const icon of ["terminal", "message-square", "arrow-down"]) {
    assert.match(readFileSync(new URL(`../mods/agent-chat-pane/${icon}.svg`, import.meta.url), "utf8"), /^<svg /, `${icon} ships with the mod`);
  }
  assert.match(readFileSync(new URL("../mods/agent-chat-pane/LICENSE-Lucide.txt", import.meta.url), "utf8"), /^ISC License/);
});

test("the toggle key switches the view while the header is not hovered and its controls are hidden", () => {
  const { view, sizes } = draw("p1", { measured: 120 });
  assert.equal(view.hovered, false);
  assert.deepEqual(width(sizes, "ph-reveal-p1"), [0]);
  inert("p1");
  toggle();
  assert.deepEqual(commands, [["pane.zoom", { pane: "chat1" }]]);
});

test("hovering and leaving the header redraws it with the buttons shown, then hidden again", () => {
  const { view } = draw("p1");
  const onHover = globalThis.hovers.get("pane-head-p1");
  const cx = context();
  onHover(true, cx);
  assert.equal(cx.notified, 1);
  assert.equal(draw("p1", { hovered: view.hovered }).clicks.has("ph-x-p1"), true, "shown after the pointer enters");
  onHover(false, cx);
  assert.equal(cx.notified, 2);
  const left = draw("p1", { hovered: view.hovered, measured: 120 });
  assert.deepEqual(width(left.sizes, "ph-reveal-p1"), [0], "closed after the pointer leaves");
  assert.equal(left.clicks.has("ph-x-p1"), false);
});

test("the copied header keeps Herdr's divider side and status marks: bottom position, spinner while working, dot when done", () => {
  livePanes = [plain({ status: "working" })];
  draw("p2");
  assert.ok(globalThis.styles.some(([at, k]) => at === "pane-head-p2" && k === "border_b"));
  assert.ok(!globalThis.styles.some(([at, k]) => at === "pane-head-p2" && k === "border_t"));
  assert.deepEqual(marks(globalThis.icons), ["mods/workspace-chrome/spinner.svg"]);
  position = "bottom";
  livePanes = [plain({ status: "done" })];
  const { texts } = draw("p2");
  assert.ok(globalThis.styles.some(([at, k]) => at === "pane-head-p2" && k === "border_t"));
  assert.ok(!globalThis.styles.some(([at, k]) => at === "pane-head-p2" && k === "border_b"));
  assert.deepEqual(marks(globalThis.icons), []);
  assert.ok(globalThis.styles.some(([, k, color]) => k === "bg" && color === "done"), "the done dot");
  assert.deepEqual(texts, ["zsh", "~"]);
  livePanes = [plain({ status: "idle" })];
  draw("p2");
  assert.ok(!globalThis.styles.some(([, k, color]) => k === "bg" && color === "done"));
});

test("a terminal with a chat shows the Terminal and Chat icons, marks the zoomed one, and a click shows the chosen pane", () => {
  const { texts, clicks, icons } = draw("p1", { hovered: true });
  assert.deepEqual(texts, ["Claude Code", "~/work"]);
  assert.ok(icons.includes("icons/claude.svg") && icons.includes("mods/workspace-chrome/spinner.svg"));
  assert.ok(!marked("ph-terminal-p1") && !marked("ph-chat-p1"), "neither fills the tab yet");
  assert.equal(click(clicks, "ph-chat-p1").stopped, 1);
  assert.deepEqual(commands, [["pane.zoom", { pane: "chat1" }]]);
  livePanes = [term({ zoomed: true, focused: true }), chat(), plain()];
  commands = [];
  const zoomed = draw("p1", { hovered: true });
  assert.ok(marked("ph-terminal-p1") && !marked("ph-chat-p1"));
  click(zoomed.clicks, "ph-terminal-p1");
  click(zoomed.clicks, "ph-chat-p1");
  assert.deepEqual(commands, [["pane.focus", { pane: "p1" }], ["pane.zoom", { pane: "chat1" }]]);
});

test("the chat pane's header carries its terminal's label and status, Latest and the switch, with Chat marked while it is zoomed", () => {
  livePanes = [term({ status: "blocked" }), chat({ zoomed: true, focused: true }), plain()];
  const { texts, clicks, icons } = draw("chat1", { hovered: true });
  assert.deepEqual(texts, ["Claude Code", "~/work", "Needs you"]);
  assert.ok(icons.includes("icons/claude.svg"));
  assert.ok(marked("ph-chat-chat1") && !marked("ph-terminal-chat1"));
  assert.equal(click(clicks, "ph-latest-chat1").stopped, 1);
  assert.equal(store["agent-chat.latest"].pane, "chat1");
  assert.ok(Number.isFinite(store["agent-chat.latest"].at));
  assert.deepEqual(commands, []);
  click(clicks, "ph-terminal-chat1");
  assert.deepEqual(commands, [["pane.zoom", { pane: "p1" }]]);
  store["agent-chat.panes"] = {};
  const lost = draw("chat1", { hovered: true });
  assert.deepEqual(lost.texts, ["agent-chat", ""], "a chat whose terminal is unknown shows its own title");
  assert.ok(!lost.ids.includes("ph-views-chat1") && !lost.ids.includes("ph-latest-chat1"), "and no switch and no Latest");
});

test("the chat pane's header shows its terminal's agent status in every state, as the terminal's own header does, and follows each change", () => {
  const activity = (pane) => {
    const { texts, icons } = draw(pane);
    return {
      texts,
      icons: marks(icons),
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

test("no header shows a step text, even with an old agent-chat.activity value left in the shared store", () => {
  store["agent-chat.activity"] = { t1: "Bash: run the tests", t2: "Read: main.js" };
  for (const [status, mark] of [["working", []], ["blocked", ["Needs you"]], ["done", []]]) {
    livePanes = [term({ status }), chat(), plain({ status: "working" })];
    assert.deepEqual(draw("p1").texts, ["Claude Code", "~/work", ...mark], `terminal header, ${status}`);
    assert.deepEqual(draw("chat1").texts, ["Claude Code", "~/work", ...mark], `chat header, ${status}`);
    assert.deepEqual(draw("p2").texts, ["zsh", "~"], `ordinary header, ${status}`);
  }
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

const splitMakes = (pane) => (name, args) => {
  commands.push([name, args]);
  if (name === "pane.split") livePanes = [...livePanes, chat({ pane })];
  return null;
};

test("the chat command splits a terminal chat beside the focused terminal from that pane's header copy only, and records the new pane", async () => {
  livePanes = [term(), plain()];
  store = {};
  globalThis.host.run = splitMakes("chat7");
  for (const pane of ["p1", "p2"]) {
    shownProps = { pane };
    await terminalChat(context());
  }
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p1", mod: "agent-chat", props: { terminal: "t1" } }]]);
  assert.deepEqual(store["agent-chat.panes"], { t1: ["chat7"] });
  assert.deepEqual(notes, []);
  assert.equal(store["agent-chat.launch"], undefined);
});

test("the chat command adds its new pane to the shared record and keeps another terminal's pairing", async () => {
  livePanes = [term(), chat(), plain(), chat({ pane: "chat2" })];
  store = { "agent-chat.panes": { t1: ["chat1"], t2: ["chat2"] } };
  shownProps = { pane: "p1" };
  globalThis.host.run = splitMakes("chat9");
  await terminalChat(context());
  assert.deepEqual(store["agent-chat.panes"], { t1: ["chat1", "chat9"], t2: ["chat2"] });
  assert.deepEqual(notes, []);
});

test("the chat command does nothing with no focused pane, and splits nothing but shows a notice for a terminal on another machine", async () => {
  shownProps = { pane: "p1" };
  for (const target of [null, { pane: "p9", terminal: null }]) {
    focusedNow = target;
    await terminalChat(context());
  }
  assert.deepEqual([commands, notes], [[], []]);
  focusedNow = { pane: "p1", terminal: "box/t6" };
  await terminalChat(context());
  assert.deepEqual(commands, []);
  assert.equal(notes.length, 1);
});

test("a split Herdr refuses shows Herdr's error and records nothing", async () => {
  shownProps = { pane: "p1" };
  globalThis.host.run = () => { throw new Error("pane p1 is not in the layout"); };
  await terminalChat(context());
  assert.equal(notes.length, 1);
  assert.ok(notes[0].body.includes("pane p1 is not in the layout"));
  assert.deepEqual(store["agent-chat.panes"], { t1: ["chat1"] });
});

test("a chat pane that shows in Herdr's pane list only after the split returns is recorded with no notice, and one that never shows gets a notice", async () => {
  livePanes = [term()];
  store = {};
  shownProps = { pane: "p1" };
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    setTimeout(() => { livePanes = [...livePanes, chat({ pane: "chat-late" })]; }, 120);
  };
  await terminalChat(context());
  assert.deepEqual(notes, []);
  assert.deepEqual(store["agent-chat.panes"], { t1: ["chat-late"] });
  globalThis.host.run = (name, args) => { commands.push([name, args]); };
  await terminalChat(context());
  assert.equal(notes.length, 1);
  assert.deepEqual(store["agent-chat.panes"], { t1: ["chat-late"] });
});

test("the new pane is recorded under its terminal alone, another terminal's live pairing stays, and dead or remote entries drop out", () => {
  const live = [term(), chat({ pane: "chat1" }), chat({ pane: "chat2" })];
  assert.deepEqual(withChat({ t2: ["chat2", "gone"], t1: ["chat1"], "box/t3": ["chat1"], t3: ["chat3"] }, [...live, chat({ pane: "chat3" })], "t1", "chat2"), { t1: ["chat1", "chat2"], t3: ["chat3"] });
  assert.deepEqual(withChat(null, live, "t1", "chat1"), { t1: ["chat1"] });
  assert.equal(newChat([term()], live), null);
  assert.equal(newChat(live.slice(0, 2), live), "chat2");
  assert.equal(localTerminal("t1"), true);
  assert.equal(localTerminal("box/t1"), false);
  assert.equal(localTerminal(null), false);
});

test("the chat command reaches terminalChat through nextCommand", async () => {
  livePanes = [term(), chat(), plain(), chat({ pane: "chat2" })];
  const seeded = { t1: ["chat1"], t2: ["chat2"] };
  store = { "agent-chat.panes": seeded };
  globalThis.host.run = splitMakes("chat8");
  draw("p1");
  await flush();
  waiting.shift()("chat");
  await until(() => store["agent-chat.panes"] !== seeded);
  assert.deepEqual(store["agent-chat.panes"], { t1: ["chat1", "chat8"], t2: ["chat2"] });
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p1", mod: "agent-chat", props: { terminal: "t1" } }]]);
});

test("the header mod's palette entries are Agent chat (terminal) and Continue in chat, each on its own command", () => {
  const manifest = JSON.parse(readFileSync(new URL("../mods/agent-chat-pane/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.palette.map(({ title, command, args }) => ({ title, command, args })), [
    { title: "Agent chat (terminal)", command: "agent-chat-pane.chat", args: undefined },
    { title: "Continue in chat", command: "agent-chat-pane.continue", args: undefined },
  ]);
  const chat = JSON.parse(readFileSync(new URL("../mods/agent-chat/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(chat.palette.map(({ title, command, args }) => ({ title, command, args })), [{ title: "Agent chat", command: "mod.open", args: { name: "agent-chat" } }]);
});

test("Continue in chat from the focused terminal's header copy opens the agent-chat dialog with that terminal, pane, space and folder", () => {
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/home/me/work" };
  continueChat();
  assert.deepEqual(overlays, [{ mod: "agent-chat", kind: "dialog", ...CONTINUE_SIZE, props: { continue: { terminal: "t1", pane: "p1", space: "s1", cwd: "/home/me/work" } } }]);
  assert.deepEqual(commands, []);
  assert.deepEqual(notes, []);
  assert.equal(store["agent-chat.panes"].t1.length, 1);
});

test("Continue in chat passes a remote terminal as Herdr names it, and a null folder when Herdr knows none", () => {
  focusedNow = { space: "vps/s2", tab: "vps/tab7", pane: "vps/p3", terminal: "vps/t7", cwd: null };
  shownProps = { pane: "vps/p3" };
  continueChat();
  assert.deepEqual(overlays.map((spec) => spec.props), [{ continue: { terminal: "vps/t7", pane: "vps/p3", space: "vps/s2", cwd: null } }]);
});

test("Continue in chat acts only in the focused pane's own header copy, and a mod pane gets a notice and no dialog", () => {
  focusedNow = { space: "s1", tab: "tab1", pane: "p2", terminal: "t2", cwd: "/home/me" };
  continueChat();
  focusedNow = { space: "s1", tab: "tab1", pane: null, terminal: null, cwd: null };
  continueChat();
  assert.deepEqual(overlays, []);
  assert.deepEqual(notes, []);
  focusedNow = { space: "s1", tab: "tab1", pane: "chat1", terminal: null, cwd: null };
  continueChat();
  assert.deepEqual(notes, [], "another pane's copy says nothing about a focused mod pane");
  const kept = JSON.stringify(store);
  shownProps = { pane: "chat1" };
  continueChat();
  assert.deepEqual(overlays, []);
  assert.deepEqual(commands, []);
  assert.equal(JSON.stringify(store), kept);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "info");
  assert.ok(typeof notes[0].body === "string" && notes[0].body.length > 0);
});

test("a dialog Herdr refuses to open shows Herdr's reason", () => {
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/home/me/work" };
  overlayRefusal = new Error("ui busy");
  continueChat();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.match(notes[0].body, /ui busy/);
});

test("the header copy's continue command runs Continue in chat", async () => {
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/home/me/work" };
  const view = new Pane();
  const cx = { notify() {}, spawn: (body) => body(cx), sleep: async () => {} };
  view.init(shownProps, cx);
  await Promise.resolve();
  waiting.shift()("continue");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(overlays.length, 1);
});
