import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const element = `
const make = (label = null) => {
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
        if (k === "text_color") globalThis.inks.push([id ?? label, args[0]]);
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
  "gpui-kit": `${element} export class View {} export const div = () => make(); export const svg = (path) => { globalThis.icons.push(path); return make(path); }; export const image = (path) => { globalThis.icons.push(path); return make(); };`,
  "gpui-base": `${element} export const h_flex = () => make();`,
  herdr: ["checking", "exec", "focused", "hc", "home", "machines", "nextCommand", "notify", "openOverlay", "panes", "props", "run", "setShared", "settings", "shared", "spaces", "terminals", "theme", "window"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
register(`data:text/javascript,${encodeURIComponent(`const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { CONTINUE_SIZE, OPEN_OVERLAY, default: Pane, continueChat, newChatTab } = await import("../mods/agent-chat-pane/main.js");
const { ORPHAN_MS, SWEEP_MS } = await import("../mods/agent-chat-pane/sweep.js");
const { PUMP_MS } = await import("../mods/agent-chat-pane/pump.js");
const { HANDBACK_MS, PROBE_MS, SEEN_LABEL, SESSION_LABEL, SWITCHING_MS, SWITCH_LABEL, SWITCH_MS, TAKEOVER_KEY, TAKING_KEY, chatHost, chatStatus, claudeIn, handback, hostedOf, lineIn, lineback, newChat, takingNow, unseenTurn, withSwitch, withTakeover, withTaking, withoutTaking } = await import("../mods/agent-chat-pane/pair.js");

const claude = { name: "Claude Code", agent: true, icon: "icons/claude.svg", tint: false };
const term = (extra = {}) => ({ pane: "p1", terminal: "t1", tab: "tab1", title: "claude", name: null, cwd: "/home/me/work", status: "working", program: claude, focused: false, zoomed: false, ...extra });
const chat = (extra = {}) => ({ pane: "chat1", terminal: null, mod: "agent-chat", tab: "tab1", title: "agent-chat", name: null, focused: false, zoomed: false, ...extra });
const plain = (extra = {}) => ({ pane: "p2", terminal: "t2", tab: "tab1", title: "zsh", name: null, cwd: "/home/me", status: null, program: { name: "zsh", shell: true }, focused: false, zoomed: false, ...extra });
const SESSION = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const chatHostAt = (extra = {}) => ({ address: "t9", state: "live", labels: { "agent-chat.session": SESSION }, status: "idle", turn: 0, ...extra });
const HOST_AT = { working: { status: "working", turn: 1 }, blocked: { status: "blocked", turn: 1 }, done: { status: "idle", turn: 2 }, idle: { status: "idle", turn: 2, labels: { "agent-chat.session": SESSION, "herdr.seen": "2" } } };
const allAt = (status) => {
  liveTerminals = status ? [chatHostAt(HOST_AT[status])] : [];
  return [term({ status }), chat(), plain({ status })];
};

let liveTerminals, timers, livePanes, liveSpaces, store, commands, focusedNow, shownProps, waiting, checkingNow, appSettings, notes, overlays, overlayRefusal, labelled, labelResult, appWindow, execs;

beforeEach(() => {
  livePanes = [term(), chat(), plain()];
  liveTerminals = [];
  timers = [];
  liveSpaces = [{ id: "s1", machine: null, tabs: [{ id: "tab1" }] }, { id: "vps/s2", machine: "vps", tabs: [{ id: "vps/tab7" }] }];
  store = { "agent-chat.hosted": { chat1: { session: "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11", machine: null } } };
  commands = [];
  focusedNow = { pane: "p1", terminal: "t1" };
  shownProps = { pane: "p1", terminal: "t1" };
  waiting = [];
  checkingNow = false;
  appSettings = {};
  notes = [];
  overlays = [];
  overlayRefusal = null;
  labelled = [];
  execs = [];
  labelResult = () => Promise.resolve({ code: 0, stdout: "", stderr: "" });
  appWindow = { active: true, visible: true };
  globalThis.host = {
    hc: (args) => { labelled.push(args); return labelResult(args); },
    exec: (command, args, options) => {
      execs.push([command, args, options]);
      if (command !== "/bin/sh" || args[2] !== "sh") return Promise.reject(new Error("not an hc line"));
      labelled.push(args.slice(3));
      return labelResult(args.slice(3));
    },
    window: () => appWindow,
    openOverlay: (spec) => {
      if (overlayRefusal) throw overlayRefusal;
      overlays.push(spec);
      return "ov-1";
    },
    checking: () => checkingNow,
    focused: () => focusedNow,
    home: () => "/home/me",
    nextCommand: () => new Promise((resolve) => waiting.push(resolve)),
    notify: (n) => { notes.push(n); return "n"; },
    panes: () => livePanes.map((p) => ({ ...p })),
    machines: () => [{ name: null, layout: "ready" }],
    props: () => shownProps,
    settings: () => appSettings,
    run: (name, args) => { commands.push([name, args]); return null; },
    setShared: (key, value) => { store[key] = value; return null; },
    shared: (key) => store[key],
    spaces: () => liveSpaces,
    terminals: () => liveTerminals.map((entry) => ({ ...entry })),
    theme: () => new Proxy({}, { get: (_t, k) => String(k) }),
  };
});

function context() {
  const cx = { notified: 0, stopped: 0, timer: { every: (ms, body) => { timers.push({ ms, body, cx }); if (ms === PUMP_MS) setInterval(() => body(cx), ms).unref(); } }, sleep: (ms = 0) => new Promise((r) => setTimeout(r, ms)), notify() { cx.notified += 1; }, stop_propagation() { cx.stopped += 1; }, spawn(body) { return Promise.resolve().then(() => body(cx)); } };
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
  globalThis.inks = [];
  globalThis.clicks = new Map();
  globalThis.hovers = new Map();
  globalThis.sizers = new Map();
  view.render(context());
  return { texts: globalThis.drawn.filter(([, , seen]) => !seen.hidden).map(([, text]) => text), drawn: globalThis.drawn, inks: globalThis.inks, sizes: globalThis.sizes, clicks: globalThis.clicks, icons: globalThis.icons, ids: globalThis.ids, styles: globalThis.styles, motion: globalThis.motion, sizers: globalThis.sizers, view };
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

const offers = (ids, pane) => ["terminal", "chat"].filter((view) => ids.includes(`ph-${view}-${pane}`));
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

test("an ordinary terminal pane keeps Herdr's header: icon, name, folder, status, focus on click, and Chat and the four pane buttons on hover", () => {
  livePanes = [term(), plain({ status: "blocked" })];
  const { texts, clicks, icons } = draw("p2");
  assert.deepEqual(texts, ["zsh", "~", "Needs you"]);
  assert.deepEqual(marks(icons), []);
  click(clicks, "pane-head-p2");
  assert.deepEqual(commands, [["pane.focus", { pane: "p2" }]]);
  const hover = draw("p2", { hovered: true });
  assert.deepEqual(hover.icons, ["mods/agent-chat-pane/message-square.svg", "mods/agent-chat-pane/split-right.svg", "mods/agent-chat-pane/split-down.svg", "mods/agent-chat-pane/zoom.svg", "mods/agent-chat-pane/close.svg"]);
  commands = [];
  for (const id of ["ph-r-p2", "ph-d-p2", "ph-z-p2", "ph-x-p2"]) assert.equal(click(hover.clicks, id).stopped, 1, id);
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p2" }], ["pane.split", { direction: "down", pane: "p2" }], ["pane.zoom", { pane: "p2" }], ["pane.close", { pane: "p2" }]]);
  assert.deepEqual(offers(hover.ids, "p2"), ["chat"], "the switch offers only Chat");
  assert.ok(!hover.ids.includes("ph-latest-p2"), "no Latest");
  livePanes = [plain(), { pane: "m1", terminal: null, mod: "notes", tab: "tab1", title: "notes", name: null, focused: false, zoomed: false }];
  assert.deepEqual(offers(draw("m1", { hovered: true }).ids, "m1"), [], "another mod's pane gets no switch");
  livePanes = [plain({ zoomed: true, status: "done", name: "build" })];
  const zoomed = draw("p2", { hovered: true });
  assert.deepEqual([zoomed.texts[0], zoomed.texts.at(-1)], ["build", "~"]);
  assert.deepEqual(zoomed.icons, ["mods/agent-chat-pane/unzoom.svg", "mods/agent-chat-pane/message-square.svg", "mods/agent-chat-pane/split-right.svg", "mods/agent-chat-pane/split-down.svg", "mods/agent-chat-pane/unzoom.svg", "mods/agent-chat-pane/close.svg"], "the pill and the zoom button itself both draw unzoom, and nothing draws zoom");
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

const CONTROLS = { p1: ["chat", ...TOOLS], chat1: ["terminal", ...TOOLS], p2: ["chat", ...TOOLS] };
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
    assert.ok(order.every((at, i) => at > rest.ids.indexOf(`ph-tools-${pane}`) && (i === 0 || at > order[i - 1])), `${pane}: the switch, then split, zoom and close, all in the one group`);
  }
});

test("the status mark sits before the controls' reveal at the end of every header, and the controls come last", () => {
  for (const status of ["working", "blocked", "done"]) {
    livePanes = allAt(status);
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
    livePanes = allAt(status);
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
      livePanes = allAt(status);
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
      livePanes = allAt(status);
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
  livePanes = allAt("blocked");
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

test("on hover the controls show and act: split, zoom and close run their command", () => {
  for (const pane of ["p1", "chat1", "p2"]) {
    const hover = draw(pane, { hovered: true, measured: 120 });
    assert.deepEqual(width(hover.sizes, `ph-reveal-${pane}`), [120], `${pane}: shown on hover`);
    commands = [];
    for (const id of TOOLS.map((k) => `ph-${k}-${pane}`)) assert.equal(click(hover.clicks, id).stopped, 1, id);
    assert.deepEqual(commands.map(([name]) => name), ["pane.split", "pane.split", "pane.zoom", "pane.close"], pane);
    assert.ok(commands.every(([, args]) => args.pane === pane), pane);
  }
});

test("the switch is an icon that ships with the mod: Chat on a terminal, Terminal on a hosted chat pane", () => {
  const terminal = draw("p1", { hovered: true });
  assert.ok(terminal.icons.includes("mods/agent-chat-pane/message-square.svg") && !terminal.icons.includes("mods/agent-chat-pane/terminal.svg"));
  const chatHead = draw("chat1", { hovered: true });
  assert.ok(chatHead.icons.includes("mods/agent-chat-pane/terminal.svg") && !chatHead.icons.includes("mods/agent-chat-pane/message-square.svg"));
  for (const icon of ["terminal", "message-square"]) {
    assert.match(readFileSync(new URL(`../mods/agent-chat-pane/${icon}.svg`, import.meta.url), "utf8"), /^<svg /, `${icon} ships with the mod`);
  }
  assert.match(readFileSync(new URL("../mods/agent-chat-pane/LICENSE-Lucide.txt", import.meta.url), "utf8"), /^ISC License/);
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

test("the copied header keeps Herdr's status marks: spinner while working, dot when done, nothing when idle", () => {
  livePanes = [plain({ status: "working" })];
  draw("p2");
  assert.deepEqual(marks(globalThis.icons), ["mods/workspace-chrome/spinner.svg"]);
  livePanes = [plain({ status: "done" })];
  const { texts } = draw("p2");
  assert.deepEqual(marks(globalThis.icons), []);
  assert.ok(globalThis.styles.some(([, k, color]) => k === "bg" && color === "done"), "the done dot");
  assert.deepEqual(texts, ["zsh", "~"]);
  livePanes = [plain({ status: "idle" })];
  draw("p2");
  assert.ok(!globalThis.styles.some(([, k, color]) => k === "bg" && color === "done"));
});

test("the name skips a title that is only the terminal's address, as Herdr's sheet-pane does", () => {
  const bare = (extra) => ({ pane: "p3", terminal: "t3", tab: "tab1", title: null, name: null, cwd: "/home/me", status: null, program: null, focused: false, zoomed: false, ...extra });
  livePanes = [bare({ title: "t3" })];
  assert.equal(draw("p3").texts[0], "terminal", "the terminal's own address");
  livePanes = [bare({ title: "t16" })];
  assert.equal(draw("p3").texts[0], "terminal", "any address of that shape");
  livePanes = [bare({ terminal: "vps/t7", title: "vps/t7" })];
  assert.equal(draw("p3").texts[0], "terminal", "a remote terminal's address");
  livePanes = [bare({ title: "vim notes.md" })];
  assert.equal(draw("p3").texts[0], "vim notes.md", "a title the program set");
  livePanes = [bare({ title: "t3", program: { name: "htop" } })];
  assert.equal(draw("p3").texts[0], "htop", "the program's name before the fallback");
});

test("the folder carries the pane's git branch when Herdr knows one", () => {
  livePanes = [term({ branch: "feat/agent-chat" })];
  assert.deepEqual(draw("p1").texts.slice(0, 2), ["Claude Code", "~/work · feat/agent-chat"]);
  livePanes = [term({ branch: null })];
  assert.deepEqual(draw("p1").texts.slice(0, 2), ["Claude Code", "~/work"]);
});

test("a zoomed pane shows a pill that unzooms the pane and does not also focus it", () => {
  livePanes = [term({ zoomed: true }), plain(), plain({ pane: "p9", terminal: "t9", tab: "tab2" })];
  const { ids, clicks, drawn } = draw("p1");
  assert.ok(ids.includes("ph-zoomed-p1"));
  const pill = drawn.filter(([at]) => at === "ph-zoomed-p1").map(([, text]) => text);
  assert.ok(pill.some((text) => /\b2\b/.test(text)), "the pill counts the two panes on its own tab");
  assert.ok(!pill.some((text) => /\b3\b/.test(text)), "and not the pane on another tab");
  const cx = click(clicks, "ph-zoomed-p1");
  assert.equal(cx.stopped, 1);
  assert.deepEqual(commands, [["pane.zoom", { pane: "p1" }]]);
  livePanes = [term({ zoomed: false }), plain()];
  assert.ok(!draw("p1").ids.includes("ph-zoomed-p1"), "no pill on a pane that is not zoomed");
});

test("with a program background the header draws no fill of its own and reads in an ink that contrasts with it", () => {
  livePanes = [plain()];
  draw("p2");
  assert.ok(said("pane-head-p2", "bg").length === 1, "the app's own fill without a program background");
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  for (const background of ["#ffffff", "#f5f0e1", "#808080", "#101418", "#1e1e2e"]) {
    for (const focused of [true, false]) {
      livePanes = [plain({ program_background: background, focused, status: "blocked" })];
      const { inks } = draw("p2");
      assert.deepEqual(said("pane-head-p2", "bg"), [], `${background}: the program's color shows through`);
      for (const id of ["ph-name-p2", "ph-badge-p2"]) {
        const drawnInks = inks.filter(([at]) => at === id).map(([, color]) => color);
        assert.equal(drawnInks.length, 1, `${background}, focused ${focused}: ${id} has one ink`);
        assert.ok(contrast(drawnInks[0], background) >= 4.5, `${background}, focused ${focused}: ${id} reads at WCAG AA, got ${drawnInks[0]}`);
      }
    }
  }
});

test("the focused pane's icon and name read in a stronger ink than an unfocused pane's", () => {
  const tinted = { name: "zsh", shell: true, icon: "icons/zsh.svg", tint: true };
  const inkOf = (focused) => {
    livePanes = [plain({ program: tinted, focused })];
    const { inks } = draw("p2");
    return { icon: inks.filter(([at]) => at === "icons/zsh.svg").map(([, c]) => c), name: inks.filter(([at]) => at === "ph-name-p2").map(([, c]) => c) };
  };
  const on = inkOf(true);
  const off = inkOf(false);
  assert.equal(on.icon.length, 1);
  assert.notDeepEqual(on.icon, off.icon, "the icon follows focus");
  assert.notDeepEqual(on.name, off.name, "the name follows focus");
  assert.deepEqual(on.icon, on.name, "the focused icon takes the name's ink");
});

test("no header shows a step text, even with an old agent-chat.activity value left in the shared store", () => {
  store["agent-chat.activity"] = { t1: "Bash: run the tests", t2: "Read: main.js" };
  for (const [status, mark] of [["working", []], ["blocked", ["Needs you"]], ["done", []]]) {
    livePanes = [...allAt(status).slice(0, 2), plain({ status: "working" })];
    assert.deepEqual(draw("p1").texts, ["Claude Code", "~/work", ...mark], `terminal header, ${status}`);
    assert.deepEqual(draw("chat1").texts, ["agent-chat", "", ...mark], `chat header, ${status}`);
    assert.deepEqual(draw("p2").texts, ["zsh", "~"], `ordinary header, ${status}`);
  }
});

test("during a check the header listens for no command", async () => {
  checkingNow = true;
  draw("p1");
  await flush();
  assert.equal(waiting.length, 0);
});

test("the header's palette entries are Continue in chat and New chat tab, the chat's one entry opens a New chat pane in a new tab and no popup, and the header records the version of Herdr's sheet-pane mod it was cloned from", () => {
  const manifest = JSON.parse(readFileSync(new URL("../mods/agent-chat-pane/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(manifest.cloned_from, { name: "sheet-pane", version: "0.1.19" });
  assert.deepEqual(manifest.palette.map(({ title, command, args }) => ({ title, command, args })), [
    { title: "Continue in chat", command: "agent-chat-pane.continue", args: undefined },
    { title: "New chat tab", command: "agent-chat-pane.newtab", args: undefined },
  ]);
  const chat = JSON.parse(readFileSync(new URL("../mods/agent-chat/mod.json", import.meta.url), "utf8"));
  assert.deepEqual(chat.palette.map(({ command, args }) => ({ command, args })), [{ command: "tab.new", args: { mod: "agent-chat", props: { draft: true } } }]);
  assert.equal(chat.overlay, undefined, "agent-chat has no popup for mod.open to show");
});

test("Continue in chat from the focused terminal's header copy opens the agent-chat dialog with that terminal, pane, space and folder", () => {
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/home/me/work" };
  continueChat();
  assert.deepEqual(overlays, [{ mod: "agent-chat", kind: "dialog", ...CONTINUE_SIZE, props: { continue: { terminal: "t1", pane: "p1", space: "s1", cwd: "/home/me/work" } } }]);
  assert.deepEqual(commands, []);
  assert.deepEqual(notes, []);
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
  const cx = { notify() {}, spawn: (body) => body(cx), sleep: async () => {}, timer: { every() {} } };
  view.init(shownProps, cx);
  await Promise.resolve();
  waiting.shift()("continue");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(overlays.length, 1);
});

test("New chat tab from the focused pane's header copy opens the agent-chat launcher, hidden, for the focused pane's space, on a terminal or a chat", () => {
  assert.deepEqual(OPEN_OVERLAY, { mod: "agent-chat", kind: "window", frame: "none", width: 1, height: 1 });
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/home/me/work" };
  newChatTab();
  focusedNow = { space: "vps/s2", tab: "vps/tab7", pane: "vps/chat3", terminal: null, cwd: null };
  shownProps = { pane: "vps/chat3" };
  newChatTab();
  assert.deepEqual(overlays, [{ ...OPEN_OVERLAY, props: { open: { space: "s1" } } }, { ...OPEN_OVERLAY, props: { open: { space: "vps/s2" } } }]);
  assert.deepEqual(commands, []);
  assert.deepEqual(notes, []);
});

test("New chat tab acts only in the focused pane's own header copy, and says why when Herdr names no space or refuses the launcher", () => {
  focusedNow = { space: "s1", tab: "tab1", pane: "p2", terminal: "t2", cwd: "/home/me" };
  newChatTab();
  focusedNow = { space: "s1", tab: "tab1", pane: null, terminal: null, cwd: null };
  newChatTab();
  assert.deepEqual(overlays, []);
  assert.deepEqual(notes, []);
  focusedNow = { space: null, tab: "tab1", pane: "p1", terminal: "t1", cwd: null };
  newChatTab();
  assert.deepEqual(overlays, []);
  assert.deepEqual(notes.map(({ level }) => level), ["error"]);
  assert.match(notes[0].body, /which space/);
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: null };
  overlayRefusal = new Error("ui busy");
  newChatTab();
  assert.equal(notes.length, 2);
  assert.match(notes[1].body, /could not open a chat tab: ui busy/);
});

test("the header copy's newtab command runs New chat tab", async () => {
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/home/me/work" };
  const view = new Pane();
  const cx = { notify() {}, spawn: (body) => body(cx), sleep: async () => {}, timer: { every() {} } };
  view.init(shownProps, cx);
  await Promise.resolve();
  waiting.shift()("newtab");
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(overlays.map((spec) => spec.props), [{ open: { space: "s1" } }]);
});

const HOSTED_ID = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
const OTHER_ID = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
const hostedChat = (extra = {}) => chat({ pane: "chatH", ...extra });

test("hostedOf takes a hosted chat pane's session from the shared record, and nothing from a malformed entry", () => {
  const record = { chatH: { session: HOSTED_ID, machine: null }, bad: { session: "x" }, none: null };
  assert.equal(hostedOf(record, "chatH"), HOSTED_ID);
  for (const pane of ["bad", "none", "gone"]) assert.equal(hostedOf(record, pane), null, pane);
  for (const value of [null, undefined, "x", []]) assert.equal(hostedOf(value, "chatH"), null);
});

test("withSwitch keys the request by pane, keeps other fresh requests and drops stale, future and malformed ones", () => {
  const now = 100000;
  const value = {
    fresh: { session: OTHER_ID, at: now - 1000 },
    stale: { session: OTHER_ID, at: now - SWITCH_MS },
    future: { session: OTHER_ID, at: now + 1 },
    bad: { session: "x", at: now },
    chatH: { session: OTHER_ID, at: now - 5 },
  };
  assert.deepEqual(withSwitch(value, "chatH", HOSTED_ID, now), { fresh: { session: OTHER_ID, at: now - 1000 }, chatH: { session: HOSTED_ID, at: now } });
  assert.deepEqual(withSwitch(null, "chatH", HOSTED_ID, now), { chatH: { session: HOSTED_ID, at: now } });
});

test("a hosted chat pane's header offers only Terminal, which asks the chat copies through agent-chat.switch with the pane and its session", () => {
  livePanes = [hostedChat()];
  store["agent-chat.hosted"] = { chatH: { session: HOSTED_ID, machine: null } };
  const { clicks, ids } = draw("chatH", { hovered: true });
  assert.deepEqual(offers(ids, "chatH"), ["terminal"]);
  assert.equal(store["agent-chat.switch"], undefined);
  const before = Date.now();
  assert.equal(click(clicks, "ph-terminal-chatH").stopped, 1);
  assert.deepEqual(commands, [["agent-chat.switch", undefined]]);
  assert.deepEqual(Object.keys(store["agent-chat.switch"]), ["chatH"]);
  assert.equal(store["agent-chat.switch"].chatH.session, HOSTED_ID);
  assert.ok(store["agent-chat.switch"].chatH.at >= before);
  assert.deepEqual(overlays, []);
  assert.deepEqual(notes, []);
});

test("a hosted chat pane's Terminal and a plain terminal's Chat are buttons with an accessible name and a tooltip", () => {
  const named = (id) => {
    assert.deepEqual(said(id, "role"), ["button"], `${id}: role`);
    for (const kind of ["accessibility_label", "tooltip"]) {
      const [value, ...rest] = said(id, kind);
      assert.equal(rest.length, 0, `${id}: one ${kind}`);
      assert.ok(typeof value === "string" && value.trim() !== "", `${id}: a non-empty ${kind}`);
    }
  };
  livePanes = [hostedChat(), plain()];
  store["agent-chat.hosted"] = { chatH: { session: HOSTED_ID, machine: null } };
  assert.deepEqual(offers(draw("chatH", { hovered: true }).ids, "chatH"), ["terminal"]);
  named("ph-terminal-chatH");
  assert.deepEqual(offers(draw("p2", { hovered: true }).ids, "p2"), ["chat"]);
  named("ph-chat-p2");
});

test("an agent-chat pane the hosted record does not name, and one with a malformed entry, get no switch", () => {
  livePanes = [hostedChat()];
  for (const record of [undefined, {}, { chatH: { session: "nope" } }]) {
    store["agent-chat.hosted"] = record;
    assert.deepEqual(offers(draw("chatH", { hovered: true }).ids, "chatH"), [], JSON.stringify(record));
  }
});

test("a refused agent-chat.switch command shows Herdr's reason", () => {
  livePanes = [hostedChat()];
  store["agent-chat.hosted"] = { chatH: { session: HOSTED_ID, machine: null } };
  const { clicks } = draw("chatH", { hovered: true });
  globalThis.host.run = () => { throw new Error("no such mod"); };
  click(clicks, "ph-terminal-chatH");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.match(notes[0].body, /no such mod/);
});

const UUID_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const splitShows = (pane, tab = "tab1") => (name) => {
  if (name === "pane.split") livePanes = [...livePanes, { pane, terminal: null, mod: "agent-chat", tab, title: "agent-chat", name: null, focused: false, zoomed: false }];
};

test("a terminal pane's Chat opens no dialog: it splits a chat pane with a takeover token, zooms it over the terminal that is alone in its tab, swaps it into the terminal's place, and hands the work over through agent-chat.takeover", async () => {
  livePanes = [plain()];
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    splitShows("chatT")(name);
    return run(name, args);
  };
  const { clicks, ids } = draw("p2", { hovered: true });
  assert.deepEqual(offers(ids, "p2"), ["chat"]);
  const before = Date.now();
  assert.equal(click(clicks, "ph-chat-p2").stopped, 1);
  await until(() => store["agent-chat.takeover"]);
  const [split, swap] = commands;
  assert.deepEqual(Object.keys(split[1].props), ["takeover"]);
  const token = split[1].props.takeover;
  assert.match(token, UUID_TOKEN);
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p2", mod: "agent-chat", props: { takeover: token } }], ["pane.zoom", { pane: "chatT" }], ["pane.swap", { pane: "chatT", target: "p2" }]]);
  assert.deepEqual(Object.keys(store["agent-chat.takeover"]), [token]);
  const { at, ...entry } = store["agent-chat.takeover"][token];
  assert.deepEqual(entry, { terminal: "t2", pane: "p2", chat: "chatT", machine: null, cwd: "/home/me" });
  assert.ok(at >= before);
  assert.deepEqual(overlays, []);
  assert.deepEqual(notes, []);
  assert.equal(store["agent-chat.switch"], undefined);
});

test("a remote terminal pane's Chat names the terminal, pane and machine as Herdr does, and a folder Herdr does not know as null", async () => {
  livePanes = [plain({ pane: "vps/p3", terminal: "vps/t7", tab: "vps/tab7", cwd: null })];
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    splitShows("vps/chatT", "vps/tab7")(name);
    return run(name, args);
  };
  const { clicks } = draw("vps/p3", { hovered: true });
  click(clicks, "ph-chat-vps/p3");
  await until(() => store["agent-chat.takeover"]);
  const { at, ...entry } = Object.values(store["agent-chat.takeover"])[0];
  assert.deepEqual(entry, { terminal: "vps/t7", pane: "vps/p3", chat: "vps/chatT", machine: "vps", cwd: null });
  assert.deepEqual(commands.slice(1), [["pane.zoom", { pane: "vps/chatT" }], ["pane.swap", { pane: "vps/chatT", target: "vps/p3" }]]);
});

test("a terminal pane's Chat zooms the chat only when the terminal is the one pane in view: beside other panes it zooms nothing, and a zoomed terminal hands its zoom to the chat and gets it back when the swap fails", async () => {
  const zoomOf = (name, args) => {
    if (name === "pane.zoom") livePanes = livePanes.map((p) => (p.tab === "tab1" ? { ...p, zoomed: p.pane === args.pane } : p));
  };
  livePanes = [plain(), plain({ pane: "p5", terminal: "t5" })];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    splitShows("chatT")(name);
    return null;
  };
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => store["agent-chat.takeover"]);
  assert.deepEqual(commands.map(([name, args]) => [name, args.pane]), [["pane.split", "p2"], ["pane.swap", "chatT"]]);
  store["agent-chat.takeover"] = undefined;
  store["agent-chat.taking"] = {};
  commands = [];
  livePanes = [plain({ zoomed: true }), plain({ pane: "p5", terminal: "t5" })];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    splitShows("chatZ")(name);
    zoomOf(name, args);
    if (name === "pane.swap") throw new Error("not in the same tab");
    return null;
  };
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => notes.length === 1);
  assert.deepEqual(commands.map(([name, args]) => [name, args.pane]), [["pane.split", "p2"], ["pane.zoom", "chatZ"], ["pane.swap", "chatZ"], ["pane.zoom", "p2"], ["pane.close", "chatZ"]]);
  assert.ok(livePanes.find((p) => p.pane === "p2").zoomed);
});

test("a split Herdr refuses, a chat pane that never shows, and a swap Herdr refuses each leave the terminal in place, hand nothing over and say why, and a refused swap closes the new chat pane", async () => {
  livePanes = [plain()];
  globalThis.host.run = (name) => {
    commands.push([name]);
    throw new Error("layout unavailable");
  };
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => notes.length === 1);
  assert.match(notes[0].body, /layout unavailable/);
  assert.deepEqual(commands, [["pane.split"]]);
  notes = [];
  commands = [];
  globalThis.host.run = (name, args) => { commands.push([name, args]); return null; };
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => notes.length === 1);
  assert.deepEqual(commands.map(([name]) => name), ["pane.split"]);
  notes = [];
  commands = [];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    splitShows("chatT")(name);
    if (name === "pane.swap") throw new Error("not in the same tab");
    return null;
  };
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => notes.length === 1);
  assert.match(notes[0].body, /not in the same tab/);
  assert.deepEqual(commands.map(([name, args]) => [name, args.pane]), [["pane.split", "p2"], ["pane.zoom", "chatT"], ["pane.swap", "chatT"], ["pane.close", "chatT"]]);
  assert.equal(store["agent-chat.takeover"], undefined);
  assert.deepEqual(store["agent-chat.taking"], {});
  assert.deepEqual(overlays, []);
});

test("a second Chat on a terminal while its takeover runs starts nothing and says so: one split and one hand-off entry, and only a record past the switch run lets Chat start again", async () => {
  livePanes = [plain()];
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    splitShows(`chatT${commands.length}`)(name);
    return run(name, args);
  };
  const before = Date.now();
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => store["agent-chat.takeover"]);
  assert.ok(store["agent-chat.taking"].t2 >= before);
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => notes.length === 1);
  await flush();
  assert.equal(notes[0].level, "info");
  assert.equal(commands.filter(([name]) => name === "pane.split").length, 1);
  assert.equal(Object.keys(store["agent-chat.takeover"]).length, 1);
  store["agent-chat.taking"] = { t2: Date.now() - SWITCHING_MS };
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => commands.filter(([name]) => name === "pane.split").length === 2);
});

test("a terminal whose tab Herdr lists in no space opens nothing and says why", async () => {
  livePanes = [plain({ tab: "lost" })];
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => notes.length === 1);
  assert.deepEqual(commands, []);
});

test("the taking record holds a terminal for SWITCHING_MS, and drops stale, future and malformed entries on each write", () => {
  const now = 500000;
  assert.equal(TAKING_KEY, "agent-chat.taking");
  assert.equal(SWITCHING_MS, 120000);
  assert.ok(takingNow({ t2: now - SWITCHING_MS + 1 }, "t2", now));
  for (const value of [{ t2: now - SWITCHING_MS }, { t2: now + 1 }, { t2: "x" }, { t3: now }, null]) assert.equal(takingNow(value, "t2", now), false, JSON.stringify(value));
  const value = { "vps/t7": now - 5, t2: now - SWITCHING_MS, bad: "x", "": now };
  assert.deepEqual(withTaking(value, "t2", now), { "vps/t7": now - 5, t2: now });
  assert.deepEqual(withoutTaking({ "vps/t7": now - 5, t2: now - 1, old: now - SWITCHING_MS }, "t2", now), { "vps/t7": now - 5 });
});

test("withTakeover keys the hand-off by token, keeps other fresh entries and drops stale, future and non-token ones", () => {
  const now = 100000;
  const token = "5f0c2a9e-1b7d-4c3a-9e21-0d6f4b8a7c11";
  const other = "0d6f4b8a-7c11-4c3a-9e21-5f0c2a9e1b7d";
  const old = "9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
  const entry = { terminal: "t1", pane: "p1", chat: "chatT", machine: null, cwd: "/work/demo" };
  const value = { [other]: { ...entry, at: now - 10 }, [old]: { ...entry, at: now - SWITCH_MS }, [token]: { ...entry, at: now + 1 }, bad: { ...entry, at: now } };
  assert.equal(TAKEOVER_KEY, "agent-chat.takeover");
  assert.deepEqual(withTakeover(value, token, entry, now), { [other]: value[other], [token]: { ...entry, at: now } });
  assert.deepEqual(withTakeover(null, token, entry, now), { [token]: { ...entry, at: now } });
  assert.deepEqual(withTakeover(null, token, { ...entry, fill: true }, now), { [token]: { ...entry, at: now } }, "a manual hand-off carries no auto and no fill");
  assert.deepEqual(withTakeover(null, token, { ...entry, auto: true, fill: true }, now), { [token]: { ...entry, auto: true, fill: true, at: now } });
  assert.deepEqual(withTakeover(null, token, { ...entry, auto: true }, now), { [token]: { ...entry, auto: true, fill: false, at: now } });
});

const CLAUDE_RUNS = { report: { app: "claude-code" }, program: { key: "claude", shell: false, agent: true } };
const SHELL_BACK = { report: null, program: { key: "zsh", shell: true, agent: false } };
const NO_AGENT = { report: null, program: { key: "program", shell: false, agent: false } };
const SWITCH_ARGV = ["/bin/sh", "-c", "line", "sh", "/home/me", HOSTED_ID, ""];
const switched = (now, extra = {}) => ({ address: "t2", state: "live", labels: { [SWITCH_LABEL]: HOSTED_ID }, argv: SWITCH_ARGV, ...now, ...extra });
const tick = async () => {
  for (const { body, cx } of timers) body(cx);
  await flush();
};
const splits = () => commands.filter(([name]) => name === "pane.split");

function watching(pane = "p2") {
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    splitShows("chatW")(name);
    return run(name, args);
  };
  draw(pane);
}

test("claudeIn reads Claude Code's state only in a live terminal that a switch made, by its session label or its split argv, on this computer or a remote machine", () => {
  assert.equal(SWITCH_LABEL, "agent-chat.terminal");
  const cases = [
    [switched(CLAUDE_RUNS), "running"],
    [switched(SHELL_BACK), "gone"],
    [switched(NO_AGENT), "unknown"],
    [switched({ report: { app: "pi" }, program: { key: "pi", agent: true } }), "gone"],
    [switched(SHELL_BACK, { labels: {} }), "gone"],
    [switched(CLAUDE_RUNS, { argv: ["/bin/zsh", "-l"] }), "running"],
    [switched(CLAUDE_RUNS, { labels: {}, argv: ["/bin/zsh", "-l"] }), null],
    [switched(CLAUDE_RUNS, { labels: { [SWITCH_LABEL]: "not-a-session" }, argv: null }), null],
    [switched(CLAUDE_RUNS, { labels: {}, argv: ["/bin/bash", "-c", "line", "sh", "/home/me", HOSTED_ID] }), null],
    [switched(CLAUDE_RUNS, { state: "finished" }), null],
  ];
  for (const [entry, state] of cases) assert.equal(claudeIn([{ address: "t9", state: "live", ...CLAUDE_RUNS }, entry], "t2"), state, JSON.stringify(entry));
  assert.equal(claudeIn([switched(CLAUDE_RUNS, { address: "vps/t7" })], "vps/t7"), "running");
  for (const [terminals, terminal] of [[[switched(CLAUDE_RUNS)], "t3"], [[switched(CLAUDE_RUNS)], null], [null, "t2"], [[null, 5], "t2"]]) assert.equal(claudeIn(terminals, terminal), null, JSON.stringify([terminals, terminal]));
});

const fires = (steps) => {
  let seen = false;
  return steps.map(([read, state]) => {
    const next = (read === "line" ? lineback : handback)(seen, state);
    seen = next.seen;
    return next.fire;
  });
};

test("handback fires once, on the first gone after Claude Code was seen running, keeps what it saw through an unknown read, and forgets it when the terminal stops counting", () => {
  const herdr = (...states) => states.map((state) => ["herdr", state]);
  assert.deepEqual(fires(herdr("running", "running", "gone", "gone")), [false, false, true, false]);
  assert.deepEqual(fires(herdr("gone", "unknown", "gone")), [false, false, false]);
  assert.deepEqual(fires(herdr("running", "unknown", "unknown", "gone")), [false, false, false, true]);
  assert.deepEqual(fires(herdr("running", null, "gone")), [false, false, false]);
});

test("a seen switch line fires once on the read that shows it ended, holds through Herdr's shell readings and unknown reads, and a line never seen fires nothing", () => {
  assert.deepEqual(fires([["herdr", "gone"], ["line", "running"], ["herdr", "gone"], ["line", "unknown"], ["herdr", "unknown"], ["line", "running"], ["line", "gone"], ["line", "gone"]]), [false, false, false, false, false, false, true, false]);
  assert.deepEqual(fires([["herdr", "gone"], ["line", "gone"], ["herdr", "gone"]]), [false, false, false]);
  assert.deepEqual(fires([["herdr", "running"], ["herdr", "unknown"], ["line", "gone"]]), [false, false, true]);
  assert.deepEqual(fires([["line", "running"], ["herdr", null], ["line", "gone"]]), [false, false, false]);
  assert.equal(lineback(false, "gone").settled, true, "an ended line is read no more");
  assert.equal(lineback("line", "unknown").settled, false);
});

test("each header copy runs its waits and redraws on a PUMP_MS timer, watches its terminal on a HANDBACK_MS timer of 1 s and sweeps hosts on a SWEEP_MS timer, and none runs during a check", () => {
  assert.equal(HANDBACK_MS, 1000);
  draw("p2");
  assert.deepEqual(timers.map(({ ms }) => ms), [PUMP_MS, HANDBACK_MS, SWEEP_MS]);
  timers = [];
  checkingNow = true;
  draw("p2");
  assert.deepEqual(timers, []);
});

test("a header copy ends a chat host once its chat pane has been gone for ORPHAN_MS, and keeps a host whose chat pane is still listed", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [term(), plain(), chat({ pane: "chat2" })];
  liveTerminals = [chatHostAt(), chatHostAt({ address: "t8", labels: { "agent-chat.session": "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d" } })];
  store["agent-chat.hosted"] = { chat1: { session: SESSION, machine: null }, chat2: { session: "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d", machine: null } };
  draw("p2");
  const sweepTimer = timers.find(({ ms }) => ms === SWEEP_MS);
  sweepTimer.body(sweepTimer.cx);
  t.mock.timers.tick(ORPHAN_MS);
  sweepTimer.body(sweepTimer.cx);
  await flush();
  assert.deepEqual(labelled, [["kill", "t9"]]);
  t.mock.timers.reset();
});

test("once Claude Code exits in a terminal the switch made, the header takes the session back by itself through Chat's own hand-off, marked auto, and only once", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(CLAUDE_RUNS)];
  watching();
  await tick();
  await tick();
  assert.deepEqual(splits(), [], "nothing starts while Claude Code runs");
  liveTerminals = [switched(SHELL_BACK)];
  const before = Date.now();
  await tick();
  await until(() => store["agent-chat.takeover"]);
  const token = splits()[0][1].props.takeover;
  assert.match(token, UUID_TOKEN);
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p2", mod: "agent-chat", props: { takeover: token } }]], "the chat copy zooms and swaps only once its checks pass");
  const { at, ...entry } = store["agent-chat.takeover"][token];
  assert.deepEqual(entry, { terminal: "t2", pane: "p2", chat: "chatW", machine: null, cwd: "/home/me", auto: true, fill: true });
  assert.ok(at >= before);
  assert.deepEqual(notes, []);
  store["agent-chat.taking"] = {};
  await tick();
  await tick();
  assert.equal(splits().length, 1, "a terminal that stays at its shell is taken back once");
});

test("the header's take-back hands over fill false when the terminal shares its tab and is not zoomed, so the chat copy swaps with no zoom", async () => {
  livePanes = [plain(), plain({ pane: "p5", terminal: "t5" })];
  liveTerminals = [switched(CLAUDE_RUNS)];
  watching();
  await tick();
  liveTerminals = [switched(SHELL_BACK)];
  await tick();
  await until(() => store["agent-chat.takeover"]);
  assert.equal(Object.values(store["agent-chat.takeover"])[0].fill, false);
  assert.deepEqual(commands.map(([name]) => name), ["pane.split"]);
});

test("a remote switch terminal is taken back by itself with its machine in the hand-off", async () => {
  livePanes = [plain({ pane: "vps/p3", terminal: "vps/t7", tab: "vps/tab7", cwd: "/home/me/site" })];
  liveTerminals = [switched(CLAUDE_RUNS, { address: "vps/t7" })];
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    splitShows("vps/chatW", "vps/tab7")(name);
    return run(name, args);
  };
  draw("vps/p3");
  await tick();
  liveTerminals = [switched(SHELL_BACK, { address: "vps/t7" })];
  await tick();
  await until(() => store["agent-chat.takeover"]);
  const { at, ...entry } = Object.values(store["agent-chat.takeover"])[0];
  assert.deepEqual(entry, { terminal: "vps/t7", pane: "vps/p3", chat: "vps/chatW", machine: "vps", cwd: "/home/me/site", auto: true, fill: true });
});

test("the header takes nothing back from a terminal it never saw run Claude Code, from a terminal the user started, or after the terminal stopped counting as a switch terminal", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(SHELL_BACK)];
  watching();
  await tick();
  await tick();
  liveTerminals = [switched(CLAUDE_RUNS, { labels: {}, argv: ["/bin/zsh", "-l"] })];
  await tick();
  liveTerminals = [switched(SHELL_BACK, { labels: {}, argv: ["/bin/zsh", "-l"] })];
  await tick();
  liveTerminals = [switched(CLAUDE_RUNS)];
  await tick();
  liveTerminals = [];
  await tick();
  liveTerminals = [switched(SHELL_BACK)];
  await tick();
  assert.deepEqual(splits(), []);
  assert.equal(store["agent-chat.takeover"], undefined);
});

test("an unknown read between Claude Code running and its exit still takes the session back", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(CLAUDE_RUNS)];
  watching();
  await tick();
  liveTerminals = [switched(NO_AGENT)];
  await tick();
  assert.deepEqual(splits(), []);
  liveTerminals = [switched(SHELL_BACK)];
  await tick();
  await until(() => store["agent-chat.takeover"]);
  assert.equal(Object.values(store["agent-chat.takeover"])[0].auto, true);
});

test("while a switch of the terminal to a chat runs, as after Chat typed /exit, the header's own take-back starts nothing and shows no notice", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(CLAUDE_RUNS)];
  watching();
  await tick();
  store["agent-chat.taking"] = { t2: Date.now() };
  liveTerminals = [switched(SHELL_BACK)];
  await tick();
  await flush();
  assert.deepEqual(splits(), []);
  assert.deepEqual(notes, []);
});

const WRAPPER_SH = { report: null, program: { key: "sh", shell: true, agent: false } };
const LINE_ARGV = ["/bin/sh", "-c", "line", "sh", "/home/me", HOSTED_ID, "", "/home/me/.claude-work"];
const gotten = (foreground, state = "live") => ({ code: 0, stdout: JSON.stringify({ state, pid: 4100, foreground: foreground && { pid: 4100, ...foreground } }), stderr: "" });
const LINE_RUNS = gotten({ name: "sh", argv: LINE_ARGV });
const LOGIN_SHELL = gotten({ name: "zsh", argv: ["/bin/zsh", "-l"] });
const gets = () => labelled.filter(([verb]) => verb === "get");
let foregroundNow;

function reading(read) {
  foregroundNow = read;
  labelResult = (args) => (args[0] === "get" ? (typeof foregroundNow === "function" ? foregroundNow(args) : Promise.resolve(foregroundNow)) : Promise.resolve({ code: 0, stdout: "", stderr: "" }));
}

test("once Claude Code exits in a switch terminal whose foreground reads as the switch's /bin/sh, the header takes the session back by itself through Chat's own hand-off, marked auto, and only once", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  for (let i = 0; i < 4; i += 1) await tick();
  assert.deepEqual(splits(), [], "nothing starts while the switch's line still runs Claude Code");
  assert.deepEqual(gets()[0], ["get", "--json", "t2"]);
  reading(LOGIN_SHELL);
  liveTerminals = [switched(SHELL_BACK)];
  await tick();
  await until(() => store["agent-chat.takeover"]);
  const token = splits()[0][1].props.takeover;
  assert.deepEqual(commands, [["pane.split", { direction: "right", pane: "p2", mod: "agent-chat", props: { takeover: token } }]], "the chat copy zooms and swaps only once its checks pass");
  const { at, ...entry } = store["agent-chat.takeover"][token];
  assert.deepEqual(entry, { terminal: "t2", pane: "p2", chat: "chatW", machine: null, cwd: "/home/me", auto: true, fill: true });
  store["agent-chat.taking"] = {};
  for (let i = 0; i < 3; i += 1) await tick();
  assert.equal(splits().length, 1);
});

test("a remote switch terminal whose foreground reads as the switch's /bin/sh is taken back by itself once Claude Code exits, with its machine in the hand-off", async () => {
  livePanes = [plain({ pane: "vps/p3", terminal: "vps/t7", tab: "vps/tab7", cwd: "/home/me/site" })];
  liveTerminals = [switched(WRAPPER_SH, { address: "vps/t7" })];
  reading(LINE_RUNS);
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    splitShows("vps/chatW", "vps/tab7")(name);
    return run(name, args);
  };
  draw("vps/p3");
  await tick();
  await tick();
  assert.deepEqual(splits(), []);
  assert.deepEqual(gets()[0], ["get", "--json", "vps/t7"]);
  reading(LOGIN_SHELL);
  await tick();
  await until(() => store["agent-chat.takeover"]);
  const { at, ...entry } = Object.values(store["agent-chat.takeover"])[0];
  assert.deepEqual(entry, { terminal: "vps/t7", pane: "vps/p3", chat: "vps/chatW", machine: "vps", cwd: "/home/me/site", auto: true, fill: true });
});

test("while the switch's line still runs Claude Code, the header takes nothing back and touches the terminal with nothing but reads, whether Herdr names a shell or no program", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  for (const now of [WRAPPER_SH, SHELL_BACK, NO_AGENT]) {
    liveTerminals = [switched(now)];
    const before = gets().length;
    for (let i = 0; i < 3; i += 1) await tick();
    assert.ok(gets().length > before, `the header reads on while Herdr reads ${now.program.key}`);
  }
  assert.deepEqual(splits(), []);
  assert.deepEqual(commands, []);
  assert.deepEqual(store["agent-chat.takeover"], undefined);
  assert.deepEqual(labelled.filter(([verb]) => verb !== "get"), []);
});

test("a failed, unreadable or finished foreground read after the switch's line was seen takes nothing back, and the take-back still follows once the line is seen to end", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  for (const read of [{ code: 1, stdout: "", stderr: "boom" }, { code: 0, stdout: "not json", stderr: "" }, gotten(null), gotten({ name: "sh", argv: [] }), gotten({ name: "zsh", argv: ["/bin/zsh", "-l"] }, "finished")]) {
    reading(read);
    await tick();
  }
  reading(() => Promise.reject(new Error("hc gone")));
  await tick();
  assert.deepEqual(splits(), []);
  reading(LOGIN_SHELL);
  await tick();
  await until(() => store["agent-chat.takeover"]);
  assert.equal(Object.values(store["agent-chat.takeover"])[0].auto, true);
});

test("a header that never saw the switch's line run, as after Herdr restarts at the login shell, takes nothing back and reads the foreground once", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(SHELL_BACK)];
  reading(LOGIN_SHELL);
  watching();
  for (let i = 0; i < 4; i += 1) await tick();
  assert.deepEqual(splits(), []);
  assert.equal(gets().length, 1);
});

test("the header reads the foreground only while a switched session waits for its take-back: never for a terminal the user started or while Herdr names Claude Code, and no more once the line has ended or the terminal closed", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(CLAUDE_RUNS, { labels: {}, argv: ["/bin/zsh", "-l"] })];
  reading(LINE_RUNS);
  watching();
  for (let i = 0; i < 3; i += 1) await tick();
  liveTerminals = [switched(SHELL_BACK, { labels: {}, argv: ["/bin/zsh", "-l"] })];
  for (let i = 0; i < 3; i += 1) await tick();
  liveTerminals = [switched(CLAUDE_RUNS)];
  for (let i = 0; i < 3; i += 1) await tick();
  assert.deepEqual(gets(), [], "no read for a user's terminal or while Herdr names Claude Code");
  liveTerminals = [switched(WRAPPER_SH)];
  await tick();
  await tick();
  liveTerminals = [];
  const closed = gets().length;
  for (let i = 0; i < 3; i += 1) await tick();
  assert.equal(gets().length, closed, "no read once the terminal closed");
  liveTerminals = [switched(WRAPPER_SH)];
  await tick();
  reading(LOGIN_SHELL);
  await tick();
  await until(() => store["agent-chat.takeover"]);
  const taken = gets().length;
  store["agent-chat.taking"] = {};
  for (let i = 0; i < 3; i += 1) await tick();
  assert.equal(gets().length, taken, "no read once the take-back started");
});

test("today's take-back of a terminal where Herdr names Claude Code fires on its exit with no foreground read first, and a later read of the ended line takes nothing back again", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(CLAUDE_RUNS)];
  reading(LOGIN_SHELL);
  watching();
  await tick();
  liveTerminals = [switched(SHELL_BACK)];
  await tick();
  await until(() => store["agent-chat.takeover"]);
  assert.deepEqual(gets(), []);
  store["agent-chat.taking"] = {};
  for (let i = 0; i < 3; i += 1) await tick();
  assert.equal(splits().length, 1);
  assert.equal(gets().length, 1);
});

test("the header starts no second foreground read while one is still out", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  let answer;
  reading(() => new Promise((resolve) => { answer = resolve; }));
  watching();
  for (let i = 0; i < 4; i += 1) await tick();
  assert.equal(gets().length, 1);
  answer(LINE_RUNS);
  await flush();
  await tick();
  assert.equal(gets().length, 2);
});

const held = () => {
  const answers = [];
  reading(() => new Promise((resolve) => answers.push(resolve)));
  return answers;
};
const takeovers = () => Object.keys(store["agent-chat.takeover"] ?? {});

test("a foreground read that answers after Herdr names Claude Code again starts no take-back, and Claude Code's later exit still takes the session back once", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  const answers = held();
  await tick();
  assert.equal(answers.length, 1);
  liveTerminals = [switched(CLAUDE_RUNS)];
  await tick();
  answers[0](LOGIN_SHELL);
  await flush();
  await tick();
  await flush();
  assert.deepEqual(splits(), []);
  assert.deepEqual(takeovers(), []);
  liveTerminals = [switched(SHELL_BACK)];
  reading(LOGIN_SHELL);
  await tick();
  await until(() => takeovers().length === 1);
  store["agent-chat.taking"] = {};
  for (let i = 0; i < 3; i += 1) await tick();
  assert.equal(splits().length, 1);
});

test("a foreground read that never settles is given up after PROBE_MS, the header reads again, and the late answer takes nothing back", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  const answers = held();
  await tick();
  const hung = gets().length;
  for (let i = 0; i < 3; i += 1) await tick();
  t.mock.timers.tick(PROBE_MS - 1);
  await tick();
  assert.equal(gets().length, hung, "no second read while the first is out and inside its limit");
  t.mock.timers.tick(1);
  reading(LINE_RUNS);
  await tick();
  assert.equal(gets().length, hung + 1, "a new read once the limit passed");
  answers[0](LOGIN_SHELL);
  await flush();
  for (let i = 0; i < 2; i += 1) await tick();
  assert.deepEqual(splits(), []);
  assert.deepEqual(takeovers(), []);
  reading(LOGIN_SHELL);
  await tick();
  await until(() => takeovers().length === 1);
  t.mock.timers.reset();
});

test("a given-up read that answers before any new read starts takes nothing back", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  const answers = held();
  await tick();
  t.mock.timers.tick(PROBE_MS);
  answers[0](LOGIN_SHELL);
  await flush();
  assert.deepEqual(splits(), []);
  assert.deepEqual(takeovers(), []);
  t.mock.timers.reset();
});

test("after a take-back, a closed switch terminal whose id is switched again is read again, and its next exit takes the session back a second time", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  reading(LOGIN_SHELL);
  await tick();
  await until(() => takeovers().length === 1);
  store["agent-chat.taking"] = {};
  for (let i = 0; i < 2; i += 1) await tick();
  const settled = gets().length;
  livePanes = [plain()];
  liveTerminals = [];
  await tick();
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  await tick();
  assert.ok(gets().length > settled, "the switched-again terminal is read again");
  reading(LOGIN_SHELL);
  await tick();
  await until(() => takeovers().length === 2);
  assert.equal(splits().length, 2);
});

for (const [kind, move] of [
  ["closed", () => { liveTerminals = []; }],
  ["moved to another terminal", () => { livePanes = [plain({ terminal: "t3" })]; liveTerminals = [switched(WRAPPER_SH, { address: "t3" })]; }],
]) {
  test(`a foreground read that answers after its terminal ${kind} takes nothing back, and a later switch terminal is still read`, async () => {
    livePanes = [plain()];
    liveTerminals = [switched(WRAPPER_SH)];
    reading(LINE_RUNS);
    watching();
    await tick();
    const answers = held();
    await tick();
    move();
    await tick();
    answers[0](LOGIN_SHELL);
    await flush();
    const address = livePanes[0].terminal;
    if (liveTerminals.length === 0) liveTerminals = [switched(WRAPPER_SH)];
    reading(LINE_RUNS);
    const before = gets().length;
    await tick();
    assert.deepEqual(gets().slice(before), [["get", "--json", address]]);
    assert.deepEqual(splits(), []);
    assert.deepEqual(takeovers(), []);
  });
}

test("a foreground read left open across a move to another switch terminal holds off a second read until it answers, and the new terminal is then read and taken back once", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  const answers = held();
  await tick();
  const open = gets().length;
  assert.equal(answers.length, 1);
  assert.deepEqual(gets().at(-1), ["get", "--json", "t2"]);
  livePanes = [plain({ terminal: "t3" })];
  liveTerminals = [switched(WRAPPER_SH, { address: "t3" })];
  for (let i = 0; i < 3; i += 1) await tick();
  assert.equal(gets().length, open, "no second read while the read from before the move is open");
  answers[0](LOGIN_SHELL);
  await flush();
  reading(LINE_RUNS);
  await tick();
  assert.deepEqual(gets().slice(open), [["get", "--json", "t3"]]);
  assert.deepEqual(takeovers(), []);
  reading(LOGIN_SHELL);
  await tick();
  await until(() => takeovers().length === 1);
  store["agent-chat.taking"] = {};
  for (let i = 0; i < 3; i += 1) await tick();
  assert.deepEqual(takeovers().map((token) => store["agent-chat.takeover"][token].terminal), ["t3"]);
  assert.equal(splits().length, 1);
});

test("lineIn reads the switch line as running, any other live foreground argv as ended, and a read with no live foreground argv as unknown", () => {
  assert.equal(lineIn(LINE_RUNS), "running");
  const ended = [
    ["/bin/sh", "-c", "x", "sh", "/h", "not-a-uuid"],
    ["/bin/sh", "-c", "line", "bash", "/home/me", HOSTED_ID],
    ["/bin/sh", "-c", "line", "sh", "/home/me"],
    ["/bin/sh", "-x", "line", "sh", "/home/me", HOSTED_ID],
    ["/bin/zsh", "-c", "line", "sh", "/home/me", HOSTED_ID],
    ["/bin/zsh", "-l"],
  ];
  for (const argv of ended) assert.equal(lineIn(gotten({ name: "sh", argv })), "gone", JSON.stringify(argv));
  const unknown = [
    { code: 1, stdout: LOGIN_SHELL.stdout, stderr: "boom" },
    { code: 0, stdout: "not json", stderr: "" },
    gotten({ name: "zsh", argv: ["/bin/zsh", "-l"] }, "finished"),
    gotten(null),
    gotten({ name: "sh", argv: [] }),
    gotten({ name: "sh", argv: "/bin/zsh -l" }),
    null,
  ];
  for (const result of unknown) assert.equal(lineIn(result), "unknown", JSON.stringify(result));
});

test("the foreground read runs hc get through /bin/sh with Herdr ending it at PROBE_MS, and finds hc on PATH or else in ~/.local/bin", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  const [command, args, options] = execs[0];
  assert.equal(command, "/bin/sh");
  assert.deepEqual(options, { timeout: PROBE_MS });
  assert.deepEqual(args.slice(2), ["sh", "get", "--json", "t2"]);
  const root = mkdtempSync(join(tmpdir(), "agent-chat-pane-hc-"));
  try {
    const fake = (dir, name) => {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "hc"), `#!/bin/sh\necho ${name} "$@"\n`);
      chmodSync(join(dir, "hc"), 0o755);
    };
    fake(join(root, "bin"), "path");
    fake(join(root, "home", ".local", "bin"), "home");
    const run = (PATH) => spawnSync(command, args, { env: { PATH, HOME: join(root, "home") }, encoding: "utf8" }).stdout.trim();
    assert.equal(run(`${join(root, "bin")}:/usr/bin:/bin`), "path get --json t2");
    assert.equal(run("/usr/bin:/bin"), "home get --json t2");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a foreground read that never answers is ended at PROBE_MS each time, over several limits, with no two reads open at once and no take-back", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  const reads = [];
  let overlaps = 0;
  reading(() => {
    const now = Date.now();
    for (const read of reads) if (!read.ended && now - read.start >= read.timeout) {
      read.ended = true;
      read.end(new Error("timed out"));
    }
    overlaps += reads.filter((read) => !read.ended).length;
    return new Promise((_resolve, reject) => reads.push({ start: now, timeout: execs.at(-1)[2]?.timeout, end: reject, ended: false }));
  });
  for (let i = 0; i < (4 * PROBE_MS) / HANDBACK_MS; i += 1) {
    t.mock.timers.tick(HANDBACK_MS);
    await tick();
  }
  assert.ok(reads.length > 2, "the header reads again after each limit");
  assert.ok(reads.every((read) => read.timeout === PROBE_MS), "Herdr ends every read at PROBE_MS");
  assert.equal(overlaps, 0, "each read had reached its limit before the next one started");
  assert.deepEqual(splits(), []);
  assert.deepEqual(takeovers(), []);
  t.mock.timers.reset();
});

test("a foreground read that answers after its pane moved to a terminal that is not a switch terminal takes nothing back, while the old switch terminal still shows its login shell", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  const answers = held();
  await tick();
  assert.equal(answers.length, 1);
  liveTerminals = [switched(SHELL_BACK), { address: "t3", state: "live", labels: {}, argv: ["/bin/zsh", "-l"], ...SHELL_BACK }];
  livePanes = [plain({ terminal: "t3" })];
  answers[0](LOGIN_SHELL);
  await flush();
  for (let i = 0; i < 3; i += 1) await tick();
  assert.deepEqual(splits(), []);
  assert.deepEqual(takeovers(), []);
});

test("a foreground read whose start lies ahead of the clock, as after the clock was set back, is given up: the next step reads again and the old answer takes nothing back", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  await tick();
  const answers = held();
  await tick();
  const hung = gets().length;
  await tick();
  assert.equal(gets().length, hung, "no second read while the first is out");
  t.mock.timers.setTime(1_000_000 - 60_000);
  await tick();
  assert.ok(gets().length > hung, "a new read once the clock went back");
  answers[0](LOGIN_SHELL);
  await flush();
  await tick();
  assert.deepEqual(splits(), []);
  assert.deepEqual(takeovers(), []);
  t.mock.timers.reset();
});

for (const [kind, before] of [
  ["Claude Code that Herdr named", [switched(CLAUDE_RUNS), switched(SHELL_BACK, { address: "t3" })]],
  ["the switch line a read showed", [switched(WRAPPER_SH), switched(WRAPPER_SH, { address: "t3" })]],
]) {
  test(`${kind} in one switch terminal starts no take-back once the pane moves straight to another switch terminal`, async () => {
    livePanes = [plain()];
    liveTerminals = before;
    reading(LINE_RUNS);
    watching();
    await tick();
    await tick();
    livePanes = [plain({ terminal: "t3" })];
    reading(LOGIN_SHELL);
    for (let i = 0; i < 4; i += 1) await tick();
    await flush();
    assert.deepEqual(splits(), []);
    assert.deepEqual(takeovers(), []);
    assert.deepEqual(commands, []);
  });
}

test("a pane that moved to another switch terminal takes that terminal back once Claude Code exits there", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(CLAUDE_RUNS), switched(CLAUDE_RUNS, { address: "t3" })];
  reading(LINE_RUNS);
  watching();
  await tick();
  livePanes = [plain({ terminal: "t3" })];
  await tick();
  liveTerminals = [switched(CLAUDE_RUNS), switched(SHELL_BACK, { address: "t3" })];
  await tick();
  await until(() => takeovers().length === 1);
  assert.equal(Object.values(store["agent-chat.takeover"])[0].terminal, "t3");
});

test("two header copies drawn on one switch terminal take the session back exactly once", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  draw("p2");
  const copies = timers.filter(({ ms }) => ms === HANDBACK_MS);
  assert.ok(copies.length > 1);
  for (const { body, cx } of copies) {
    const before = gets().length;
    body(cx);
    await flush();
    assert.ok(gets().length > before, "each copy reads the foreground before Claude Code exits");
  }
  reading(LOGIN_SHELL);
  await tick();
  await until(() => takeovers().length === 1);
  for (let i = 0; i < 3; i += 1) await tick();
  store["agent-chat.taking"] = {};
  for (let i = 0; i < 3; i += 1) await tick();
  assert.equal(splits().length, 1);
  assert.equal(takeovers().length, 1);
});

test("chatHost finds the live host terminal that carries the session's label, on this computer or another machine, and nothing for a finished host, another session or a malformed session", () => {
  const host = chatHostAt({ address: "vps/t9" });
  const other = chatHostAt({ address: "t8", labels: { [SESSION_LABEL]: "0b7e7a52-3c1d-4f0e-8a6b-2d9c4e1f5a37" } });
  assert.equal(SESSION_LABEL, "agent-chat.session");
  assert.equal(chatHost([other, host], SESSION), host);
  assert.equal(chatHost([chatHostAt({ state: "finished" })], SESSION), null);
  assert.equal(chatHost([chatHostAt({ state: undefined })], SESSION), null);
  assert.equal(chatHost([other], SESSION), null);
  assert.equal(chatHost([host], "not-a-session"), null);
  assert.equal(chatHost([host], null), null);
  assert.equal(chatHost(null, SESSION), null);
  assert.equal(chatHost([null, 7, { state: "live" }, host], SESSION), host);
});

test("chatStatus reads working and blocked as reported, idle after an unseen turn as done, idle with the turn seen or no turn yet as idle, and anything else as no status", () => {
  assert.equal(SEEN_LABEL, "herdr.seen");
  const labels = (seen) => ({ [SESSION_LABEL]: SESSION, ...(seen === undefined ? {} : { [SEEN_LABEL]: seen }) });
  assert.equal(chatStatus(chatHostAt({ status: "working", turn: 3, labels: labels("3") })), "working");
  assert.equal(chatStatus(chatHostAt({ status: "blocked", turn: 3, labels: labels("3") })), "blocked");
  assert.equal(chatStatus(chatHostAt({ status: "idle", turn: 3 })), "done");
  assert.equal(chatStatus(chatHostAt({ status: "idle", turn: 3, labels: labels("2") })), "done");
  assert.equal(chatStatus(chatHostAt({ status: "idle", turn: 3, labels: labels("3") })), "idle");
  assert.equal(chatStatus(chatHostAt({ status: "idle", turn: 0 })), "idle");
  assert.equal(chatStatus(chatHostAt({ status: "idle", turn: undefined })), "idle");
  assert.equal(chatStatus(chatHostAt({ status: "idle", turn: "3" })), "idle");
  for (const status of ["done", "error", "unknown", null, undefined, { state: "working" }]) assert.equal(chatStatus(chatHostAt({ status, turn: 3 })), null, String(status));
  assert.equal(chatStatus(null), null);
  assert.equal(unseenTurn(chatHostAt({ status: "working", turn: 4, labels: labels("3") })), 4);
  assert.equal(unseenTurn(chatHostAt({ turn: 4, labels: labels("4") })), null);
  assert.equal(unseenTurn(null), null);
});

test("a hosted chat pane's header takes its status from the chat's host terminal: the spinner while it works, Needs you while it is blocked, the dot after an unseen turn, and nothing once seen", () => {
  for (const [status, mark] of [["working", ["spinner"]], ["blocked", ["badge"]], ["done", ["dot"]], ["idle", []]]) {
    livePanes = [chat()];
    liveTerminals = [chatHostAt(HOST_AT[status])];
    const { ids, icons, texts } = draw("chat1");
    assert.deepEqual(markOf("chat1", { ids, icons }), mark, status);
    assert.equal(texts.includes("Needs you"), status === "blocked", status);
  }
  livePanes = [chat()];
  liveTerminals = [chatHostAt({ address: "vps/t9", status: "working", turn: 1 })];
  assert.deepEqual(markOf("chat1", draw("chat1")), ["spinner"], "a host on another machine");
});

test("a chat pane gets no status mark without a live host of its own session, and a mod pane's own status is not read", () => {
  const cases = [
    ["no host", [], {}],
    ["a finished host", [chatHostAt({ status: "working", turn: 1, state: "finished" })], {}],
    ["another session's host", [chatHostAt({ status: "working", turn: 1, labels: { [SESSION_LABEL]: "0b7e7a52-3c1d-4f0e-8a6b-2d9c4e1f5a37" } })], {}],
    ["a pane the hosted record does not name", [chatHostAt({ status: "working", turn: 1 })], { "agent-chat.hosted": {} }],
    ["a malformed hosted entry", [chatHostAt({ status: "working", turn: 1 })], { "agent-chat.hosted": { chat1: { session: "nope" } } }],
  ];
  for (const [why, hosts, record] of cases) {
    Object.assign(store, record);
    livePanes = [chat({ status: "working" })];
    liveTerminals = hosts;
    assert.deepEqual(markOf("chat1", draw("chat1")), [], why);
  }
});

test("a terminal pane's header keeps Herdr's own status for its pane and ignores a chat host terminal", () => {
  livePanes = [term({ status: "blocked" }), chat()];
  liveTerminals = [chatHostAt({ status: "working", turn: 1 })];
  assert.deepEqual(markOf("p1", draw("p1")), ["badge"]);
  livePanes = [term({ status: null }), chat()];
  assert.deepEqual(markOf("p1", draw("p1")), []);
});

test("while its chat pane has focus in the active window, the header marks the host's finished turn seen once, through Herdr's herdr.seen label, so the chat's done reads idle", async () => {
  livePanes = [chat({ focused: true })];
  liveTerminals = [chatHostAt({ address: "vps/t9", status: "idle", turn: 2 })];
  draw("chat1");
  await tick();
  assert.deepEqual(labelled, [["label", "vps/t9", "herdr.seen=2"]]);
  await tick();
  assert.deepEqual(labelled, [["label", "vps/t9", "herdr.seen=2"]], "one label per turn");
  liveTerminals = [chatHostAt({ address: "vps/t9", status: "idle", turn: 2, labels: { [SESSION_LABEL]: SESSION, [SEEN_LABEL]: "2" } })];
  await tick();
  assert.equal(labelled.length, 1, "nothing once the turn is seen");
  liveTerminals = [chatHostAt({ address: "vps/t9", status: "idle", turn: 3, labels: { [SESSION_LABEL]: SESSION, [SEEN_LABEL]: "2" } })];
  await tick();
  assert.deepEqual(labelled.at(-1), ["label", "vps/t9", "herdr.seen=3"], "the next turn gets its own label");
});

test("the header marks nothing seen while its chat pane lacks focus, while the window is not active, before the first turn, or for a terminal pane", async () => {
  const cases = [
    ["an unfocused chat pane", [chat()], { active: true }],
    ["an inactive window", [chat({ focused: true })], { active: false }],
    ["no window", [chat({ focused: true })], null],
  ];
  for (const [why, shown, win] of cases) {
    timers = [];
    labelled = [];
    livePanes = shown;
    appWindow = win;
    liveTerminals = [chatHostAt({ status: "idle", turn: 2 })];
    draw("chat1");
    await tick();
    assert.deepEqual(labelled, [], why);
  }
  timers = [];
  appWindow = { active: true };
  livePanes = [chat({ focused: true })];
  liveTerminals = [chatHostAt({ status: "idle", turn: 0 })];
  draw("chat1");
  await tick();
  assert.deepEqual(labelled, [], "no turn yet");
  timers = [];
  livePanes = [plain({ focused: true, status: "done" })];
  liveTerminals = [chatHostAt({ status: "idle", turn: 2 })];
  draw("p2");
  await tick();
  assert.deepEqual(labelled, [], "a terminal pane");
});

test("a seen label Herdr refuses or cannot send is tried again on the next tick", async () => {
  livePanes = [chat({ focused: true })];
  liveTerminals = [chatHostAt({ status: "idle", turn: 2 })];
  labelResult = () => Promise.resolve({ code: 1, stdout: "", stderr: "refused" });
  draw("chat1");
  await tick();
  await flush();
  labelResult = () => Promise.reject(new Error("no core"));
  await tick();
  await flush();
  labelResult = () => Promise.resolve({ code: 0 });
  await tick();
  await flush();
  await tick();
  assert.deepEqual(labelled, [["label", "t9", "herdr.seen=2"], ["label", "t9", "herdr.seen=2"], ["label", "t9", "herdr.seen=2"]]);
});

function hostCalls() {
  const refused = [];
  let inside = 0;
  let strict = false;
  const root = context();
  const call = (fn) => (...args) => {
    inside += 1;
    try {
      return fn(...args);
    } finally {
      inside -= 1;
    }
  };
  const guard = (name) => {
    if (!strict || inside) return;
    refused.push(name);
    throw new Error(`${name} used outside a host call`);
  };
  for (const name of ["notify", "sleep", "stop_propagation"]) {
    const real = root[name];
    root[name] = (...args) => {
      guard(name);
      return real(...args);
    };
  }
  const spawn = root.spawn;
  root.spawn = (body) => {
    guard("spawn");
    return spawn(call(body));
  };
  const every = root.timer.every;
  root.timer = {
    every: (ms, fn) => {
      guard("timer");
      return every(ms, call(fn));
    },
  };
  return { root, refused, call, strict: () => (strict = true) };
}

function refusingHeader(pane) {
  shownProps = { pane };
  const view = new Pane();
  const harness = hostCalls();
  harness.call(() => view.init(shownProps, harness.root))();
  view.hovered = true;
  harness.strict();
  const press = (id) => harness.call(() => paint(view, pane).clicks.get(id)({}, harness.root))();
  return { view, press, ...harness };
}

test("with a cx that refuses every use outside a host call, Chat on a terminal waits for a chat pane that shows late, hands it over, and a later Chat on another terminal starts", async () => {
  livePanes = [plain(), plain({ pane: "p5", terminal: "t5" })];
  globalThis.host.run = (name, args) => {
    commands.push([name, args]);
    if (name === "pane.split") setTimeout(() => splitShows(`chat-${args.pane}`)(name), 3 * 50 + 10);
    return null;
  };
  const { press, refused } = refusingHeader("p2");
  press("ph-chat-p2");
  await until(() => takeovers().length === 1);
  assert.deepEqual(refused, []);
  assert.deepEqual(commands.map(([name, args]) => [name, args.pane]), [["pane.split", "p2"], ["pane.swap", "chat-p2"]]);
  const other = refusingHeader("p5");
  other.press("ph-chat-p5");
  await until(() => takeovers().length === 2);
  assert.deepEqual(other.refused, []);
  assert.deepEqual(notes, []);
});

test("with a cx that refuses every use outside a host call, a chat pane that never shows ends Chat with a notice and frees the terminal, so the next Chat on it starts again", async () => {
  livePanes = [plain()];
  const { press, refused } = refusingHeader("p2");
  press("ph-chat-p2");
  await until(() => notes.length === 1);
  assert.deepEqual(refused, []);
  assert.equal(notes[0].level, "error");
  assert.deepEqual(store["agent-chat.taking"], {});
  press("ph-chat-p2");
  await until(() => splits().length === 2);
  await until(() => notes.length === 2);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, the command loop handles each later command and redraws the header from its timer", async () => {
  focusedNow = { space: "s1", tab: "tab1", pane: "p1", terminal: "t1", cwd: "/home/me/work" };
  const { root, refused } = refusingHeader("p1");
  await flush();
  const before = root.notified;
  waiting.shift()("continue");
  await until(() => waiting.length === 1);
  waiting.shift()("newtab");
  await until(() => waiting.length === 1 && overlays.length === 2);
  await until(() => root.notified > before);
  assert.deepEqual(overlays.map((spec) => Object.keys(spec.props)), [["continue"], ["open"]]);
  assert.deepEqual(refused, []);
});

test("with a cx that refuses every use outside a host call, a foreground read that shows the switch's line ended still takes the session back once", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  const run = globalThis.host.run;
  globalThis.host.run = (name, args) => {
    splitShows("chatW")(name);
    return run(name, args);
  };
  const { refused } = refusingHeader("p2");
  for (let i = 0; i < 4; i += 1) await tick();
  assert.deepEqual(splits(), []);
  reading(LOGIN_SHELL);
  liveTerminals = [switched(SHELL_BACK)];
  await tick();
  await until(() => takeovers().length === 1);
  assert.equal(Object.values(store["agent-chat.takeover"])[0].auto, true);
  assert.deepEqual(refused, []);
});

const refuseTakeover = () => {
  const setShared = globalThis.host.setShared;
  globalThis.host.setShared = (key, value) => {
    if (key === TAKEOVER_KEY) throw new Error("store unavailable");
    return setShared(key, value);
  };
};

test("a Chat click whose space lookup throws shows one error notice and holds no terminal, so the next Chat starts", async () => {
  livePanes = [plain()];
  const spaces = globalThis.host.spaces;
  globalThis.host.spaces = () => { throw new Error("no layout"); };
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => notes.length === 1);
  await flush();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.match(notes[0].body, /no layout/);
  assert.deepEqual(store[TAKING_KEY] ?? {}, {});
  globalThis.host.spaces = spaces;
  globalThis.host.run = (name, args) => { commands.push([name, args]); splitShows("chatT")(name); return null; };
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => takeovers().length === 1);
});

test("a Chat click whose hand-off write throws shows one error notice and clears the terminal's taking record", async () => {
  livePanes = [plain()];
  globalThis.host.run = (name, args) => { commands.push([name, args]); splitShows("chatT")(name); return null; };
  refuseTakeover();
  click(draw("p2", { hovered: true }).clicks, "ph-chat-p2");
  await until(() => notes.length === 1);
  await flush();
  assert.equal(notes.length, 1);
  assert.equal(notes[0].level, "error");
  assert.match(notes[0].body, /store unavailable/);
  assert.deepEqual(store[TAKING_KEY], {});
});

test("a take-back from a foreground read whose hand-off write throws shows one error notice and clears the terminal's taking record", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(WRAPPER_SH)];
  reading(LINE_RUNS);
  watching();
  for (let i = 0; i < 4; i += 1) await tick();
  refuseTakeover();
  reading(LOGIN_SHELL);
  await tick();
  await until(() => notes.length === 1);
  await flush();
  assert.equal(splits().length, 1);
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /store unavailable/);
  assert.deepEqual(store[TAKING_KEY], {});
});

test("each timer tick and click uses the cx it was handed, never the cx init got", async () => {
  livePanes = [plain()];
  liveTerminals = [switched(CLAUDE_RUNS)];
  globalThis.host.run = (name, args) => { commands.push([name, args]); splitShows(`chat${commands.length}`)(name); return null; };
  const own = () => {
    const cx = context();
    cx.spawned = 0;
    const spawn = cx.spawn;
    cx.spawn = (body) => { cx.spawned += 1; return spawn(body); };
    return cx;
  };
  const used = (cx) => [cx.notified, cx.spawned, cx.stopped];
  const kept = [];
  const a = own();
  a.timer = { every: (ms, body) => kept.push({ ms, body }) };
  shownProps = { pane: "p2" };
  const view = new Pane();
  view.init(shownProps, a);
  const at = used(a);
  const fire = (ms, cx) => kept.find((entry) => entry.ms === ms).body(cx);
  const watch = own();
  fire(HANDBACK_MS, watch);
  liveTerminals = [switched(SHELL_BACK)];
  fire(HANDBACK_MS, watch);
  await until(() => takeovers().length === 1);
  assert.equal(watch.spawned, 1);
  const sweeping = own();
  fire(SWEEP_MS, sweeping);
  await flush();
  waiting.shift()("continue");
  await flush();
  const pumping = own();
  fire(PUMP_MS, pumping);
  assert.equal(pumping.notified, 1);
  view.hovered = true;
  store[TAKING_KEY] = {};
  const press = own();
  paint(view, "p2").clicks.get("ph-chat-p2")({}, press);
  await until(() => takeovers().length === 2);
  assert.deepEqual([press.spawned, press.stopped], [1, 1]);
  assert.deepEqual(used(sweeping), [0, 0, 0]);
  assert.deepEqual(used(a), at);
});
