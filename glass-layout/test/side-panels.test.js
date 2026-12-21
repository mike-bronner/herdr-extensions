import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const element = `const childable = (c) => ["string", "number", "boolean"].includes(typeof c) || Array.isArray(c?.kids);
const refuse = (c) => { throw new TypeError("child(value) expects an element, a string, or an entity, got " + (Array.isArray(c) ? "an array" : typeof c)); };
const el = (kind, arg) => {
  const node = { kind, arg, kids: [], ids: [], calls: [], styles: {} };
  const e = new Proxy(node, { get(t, name) {
    if (name in t) return t[name];
    if (name === "then" || typeof name === "symbol") return undefined;
    return (...a) => {
      if (name === "child" && !childable(a[0])) refuse(a[0]);
      if (name === "children") { if (typeof a[0]?.[Symbol.iterator] !== "function") refuse(a[0]); a[0] = [...a[0]]; a[0].filter((c) => !childable(c)).forEach(refuse); }
      t.calls.push([name, ...a]);
      if (name === "id") t.ids.push(a[0]);
      if (name === "child") t.kids.push(a[0]);
      if (name === "children") t.kids.push(...a[0]);
      if (name === "when" && a[0]) return a[1](e);
      if (name === "hover" || name === "focus") a[0](t.styles[name] = el("style"));
      return e;
    };
  } });
  return e;
};`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => el('div'); export const svg = (path) => el('svg', path);`,
  "gpui-base": `${element} export const h_flex = () => el('h_flex');`,
  herdr: ["spaces", "checking", "run", "theme", "shared", "layout", "window", "nextCommand", "props"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

let stored;
globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)) };
const { default: SidePanels } = await import("../mods/side-panels/main.js");
const { BINDINGS, landing, openFill } = await import("../mods/side-panels/group.js");
const { div } = await import("gpui-kit");

const COLORS = ["background", "surface", "foreground", "muted", "accent", "raised", "hover", "selected", "border"];
const theme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i + 1).padStart(6, "0")}`]));
const STACKED = ["files", "changes", "browser"];
const GROUP = [...STACKED, "pull-requests"];

const GRIP = { id: "panel-grip", type: "block", size: { px: 10 }, content: { mod: "side-panels", props: { grip: true } } };

function glass({ panel = "files", panelHidden = true, card = true, stacked = card ? GROUP : STACKED, gripFirst = false } = {}) {
  const root = {
    id: "root",
    type: "row",
    children: [
      { id: "sidebar", type: "column", size: { px: 268 }, children: [] },
      { id: "work", type: "column", children: [
        { id: "top-bar", type: "row", children: [
          { id: "tabs", type: "block", content: { mod: "sheet-tabs-browser", props: { style: "toolbar" } } },
          { id: "side-panels", type: "block", size: { px: 162 }, content: { mod: "side-panels" } },
        ] },
        { id: "work-body", type: "row", children: [
          { id: "sheet-split", type: "row", resizable: false, children: [
            { id: "sheet", type: "row", children: [
              { id: "main", type: "block", content: { tab: "active" } },
            ] },
            { id: "panel", type: "row", hidden: panelHidden, size: { px: 378 }, min: 290, max: 910, children: [
              { ...GRIP },
              { id: "panel-body", type: "stack", active: panel, children: stacked.map((id) => ({ id, type: "block", content: { mod: id } })) },
            ] },
          ] },
        ] },
      ] },
    ],
  };
  if (gripFirst) root.children[1].children.reverse();
  return root;
}

function node(root, id) {
  if (root?.id === id) return root;
  for (const child of root?.children ?? []) {
    const found = node(child, id);
    if (found) return found;
  }
  return null;
}

const MAC = { platform: "macos", titlebar: "none", buttons: false, maximized: false, fullscreen: false };
const drawn = (platform) => ({ platform, titlebar: "none", buttons: true, maximized: false, fullscreen: false });
const WINDOW_BUTTONS = [["minimize", "window.minimize"], ["maximize", "window.maximize"], ["close-window", "window.close"]];

let host, tree, commands, space, lagging, timers, queue, win, placed;
const handles = [];
function reset(shape) {
  for (const handle of handles) handle.focused = false;
  stored = new Map();
  commands = [];
  timers = [];
  queue = [];
  win = MAC;
  space = "s1";
  lagging = false;
  placed = null;
  landing.grip = null;
  landing.pills = null;
  tree = glass(shape);
  host = {
    spaces: () => ["s1", "s2"].map((id) => ({ id, active: id === space, tabs: [] })),
    checking: () => false,
    run: (name, args) => {
      commands.push([name, args]);
      if (lagging) return;
      if (name === "layout.show" || name === "layout.hide") node(tree, args.id).hidden = name === "layout.hide";
      if (name === "layout.select") node(tree, args.stack).active = args.child;
      if (name === "layout.resize") node(tree, args.id).size = { px: args.px };
    },
    theme: () => theme,
    shared: () => null,
    layout: () => tree,
    window: () => win,
    nextCommand: () => new Promise((resolve) => { queue.push(resolve); }),
    props: () => placed,
  };
  globalThis.host = host;
}
beforeEach(() => reset());

function makeCx({ bind } = {}) {
  const handle = { focused: false, focus() { this.focused = true; }, is_focused() { return this.focused; } };
  handles.push(handle);
  const cx = {
    handle,
    timer: { after: (ms, fire) => timers.push({ ms, fire }) },
    notify() {},
    stop_propagation() {},
    focus_handle: () => handle,
    bind_keys: bind ?? (() => {}),
    spawn: (task) => { task(cx); },
  };
  return cx;
}
let cx;

function find(el, id) {
  if (el?.ids?.includes(id)) return el;
  for (const kid of el?.kids ?? []) {
    const found = find(kid, id);
    if (found) return found;
  }
  return null;
}

const face = (el) => el.kids[0];
const call = (el, name, arg) => el.calls.find(([n, first]) => n === name && (arg === undefined || first === arg));
const spoken = (el) => call(el, "accessibility_label")?.[1];
const pills = (el) => [...(el?.ids ?? []).filter((id) => id.startsWith("panel-") && id !== "panel-capsule"), ...(el?.kids ?? []).flatMap(pills)];

function view() {
  cx = makeCx();
  const panels = new SidePanels();
  panels.init(null, cx);
  panels.render(cx);
  return panels;
}

function open() {
  return node(tree, "panel").hidden ? [] : [node(tree, "panel-body").active];
}

const press = (el, id) => call(find(el, `panel-${id}`), "on_click")[1]({}, cx);

function click(panels, id) {
  press(panels.render(cx), id);
  panels.render(cx);
}

function key(panels, keystroke) {
  const { action } = BINDINGS.find((b) => b.keystroke === keystroke);
  call(find(panels.render(cx), "side-panels"), "on_action", action)[2]({ action }, cx);
}

const saved = () => JSON.parse(stored.get("panels") ?? "{}");

test("the test element refuses what Herdr's child() and children() refuse, so a render that passes one fails", () => {
  for (const bad of [[div()], [], null, undefined, {}]) assert.throws(() => div().child(bad), TypeError);
  for (const bad of [[[div()]], [null], [undefined], [{}], null, undefined, {}, div()]) assert.throws(() => div().children(bad), TypeError);
  assert.doesNotThrow(() => div().child(div()).child("a").child(1).child(false).children([div(), "b", 2, true]).children(new Set([div()])));
});

test("a Pull requests pill follows the panel pills when the panel stack holds pull-requests", () => {
  assert.deepEqual(pills(view().render(cx)), GROUP.map((id) => `panel-${id}`));
});

test("a panel stack with no pull-requests block shows no Pull requests pill", () => {
  reset({ card: false });
  assert.deepEqual(pills(view().render(cx)), STACKED.map((id) => `panel-${id}`));
});

test("switching to a space with no saved choice while any panel is open closes the panel", () => {
  for (const id of GROUP) {
    reset();
    const panels = view();
    click(panels, id);
    space = "s2";
    panels.render(cx);
    panels.render(cx);
    assert.deepEqual(open(), [], id);
  }
});

test("every click leaves at most one side panel open, and a second click on the open pill closes it", () => {
  reset();
  const panels = view();
  for (const id of [...GROUP, "browser", "files", "pull-requests", "changes", "pull-requests", "files"]) {
    click(panels, id);
    assert.deepEqual(open(), [id], `after ${id}`);
  }
  click(panels, "files");
  assert.deepEqual(open(), []);
  click(panels, "pull-requests");
  click(panels, "pull-requests");
  assert.deepEqual(open(), []);
});

test("two clicks with no render between them leave exactly one side panel open, and a second click on the same pill closes it", () => {
  for (const [first, second] of [["files", "pull-requests"], ["pull-requests", "changes"], ["changes", "browser"]]) {
    reset();
    const panels = view();
    const row = panels.render(cx);
    press(row, first);
    press(row, second);
    panels.render(cx);
    assert.deepEqual(open(), [second], `${first} then ${second}`);
  }
  for (const id of GROUP) {
    reset();
    const panels = view();
    const row = panels.render(cx);
    press(row, id);
    press(row, id);
    panels.render(cx);
    assert.deepEqual(open(), [], id);
  }
});

test("while the layout has not yet applied a click, the next clicks build on it: a switch only selects, and a press on the open pill closes the panel", () => {
  reset();
  const panels = view();
  lagging = true;
  click(panels, "changes");
  click(panels, "pull-requests");
  click(panels, "pull-requests");
  assert.deepEqual(commands, [
    ["layout.select", { stack: "panel-body", child: "changes" }],
    ["layout.show", { id: "panel" }],
    ["layout.select", { stack: "panel-body", child: "pull-requests" }],
    ["layout.hide", { id: "panel" }],
  ]);
});

test("only the open pill says it is shown", () => {
  for (const id of GROUP) {
    reset();
    const panels = view();
    const closed = panels.render(cx);
    click(panels, id);
    const root = panels.render(cx);
    for (const other of GROUP) {
      const same = spoken(find(root, `panel-${other}`)) === spoken(find(closed, `panel-${other}`));
      assert.equal(same, other !== id, `${other} with ${id} open`);
    }
  }
});

test("the open pill, Pull requests included, draws no mark beside its icon and stands out only by its own fill", () => {
  for (const id of GROUP) {
    reset();
    const panels = view();
    click(panels, id);
    const root = panels.render(cx);
    const pill = (other) => face(find(root, `panel-${other}`));
    assert.deepEqual(GROUP.map((other) => pill(other).kids.map((kid) => kid.kind)), GROUP.map(() => ["svg"]), id);
    assert.deepEqual(GROUP.map((other) => Boolean(call(pill(other), "bg"))), GROUP.map((other) => other === id), id);
  }
});

test("the open pill takes the theme's background as its fill, and the surface instead when that background lets the desktop through", () => {
  const surface = theme.surface;
  for (const [background, fill] of [["#123456", "#123456"], ["#123456ff", "#123456ff"], ["#12345600", surface], ["#12345680", surface]]) {
    assert.equal(openFill({ ...theme, background }), fill, background);
  }
});

test("the open pill paints the fill the selected tab paints, in a theme whose background is translucent", () => {
  reset();
  const glassy = { ...theme, background: `${theme.background}00` };
  host.theme = () => glassy;
  const panels = view();
  click(panels, "changes");
  const root = panels.render(cx);
  assert.equal(call(face(find(root, "panel-changes")), "bg")[1], openFill(glassy));
  assert.notEqual(openFill(glassy), glassy.background);
});

test("every closed pill answers the pointer, and the open pill keeps its own fill under it, as the selected tab does", () => {
  for (const id of GROUP) {
    reset();
    const panels = view();
    click(panels, id);
    const root = panels.render(cx);
    assert.deepEqual(GROUP.map((other) => Boolean(call(face(find(root, `panel-${other}`)), "hover"))), GROUP.map((other) => other !== id), id);
  }
});

test("switching to a space that last showed Pull requests shows it again, and the other space gets its own panel back", () => {
  reset();
  const panels = view();
  click(panels, "files");
  space = "s2";
  panels.render(cx);
  click(panels, "pull-requests");
  space = "s1";
  panels.render(cx);
  panels.render(cx);
  assert.deepEqual(open(), ["files"]);
  space = "s2";
  panels.render(cx);
  panels.render(cx);
  assert.deepEqual(open(), ["pull-requests"]);
});

test("with the keyboard, the arrows move between the pills, Enter and Space open and close like a click, Escape leaves down, and Tab goes to the tab row's first group and Shift-Tab to its last", () => {
  reset({ panelHidden: false, panel: "files" });
  const panels = view();
  cx.handle.focus();
  for (let i = 0; i < GROUP.length; i++) key(panels, "right");
  key(panels, "enter");
  assert.deepEqual(open(), ["pull-requests"]);
  key(panels, "left");
  key(panels, "space");
  assert.deepEqual(open(), ["browser"]);
  key(panels, "enter");
  assert.deepEqual(open(), []);
  commands = [];
  key(panels, "escape");
  key(panels, "tab");
  key(panels, "shift-tab");
  assert.deepEqual(commands, [["pane.go", { direction: "down" }], ["sheet-tabs-browser.focus-first", undefined], ["sheet-tabs-browser.focus-last", undefined]]);
});

const ids = (el) => [...(el?.ids ?? []), ...(el?.kids ?? []).flatMap(ids)];
const controls = (el) => ids(el).filter((id) => id.startsWith("panel-") && id !== "panel-capsule" || WINDOW_BUTTONS.some(([button]) => button === id));
const border = (el) => el?.calls.filter(([name]) => name === "border_color").at(-1)?.[1];
const holds = (el) => call(el, "track_focus")?.[1];
const shown = (color) => /^#[0-9a-f]{6}00$/i.test(color ?? "") ? undefined : color;
const painted = (el) => shown(holds(el)?.is_focused() && border(el.styles.focus) !== undefined ? border(el.styles.focus) : border(el));
const frame = (root) => controls(root).map((id) => [id, painted(find(root, id))]);
const holders = (el) => [...(holds(el) ? el.ids : []), ...(el?.kids ?? []).flatMap(holders)];

function lit(looks, panels) {
  const focused = cx.handle.focused;
  cx.handle.focused = false;
  const plain = panels.render(cx);
  cx.handle.focused = focused;
  return looks.filter(([id, look]) => look !== painted(find(plain, id))).map(([id]) => id);
}

function ringOn(panels) {
  const on = lit(frame(panels.render(cx)), panels);
  assert.equal(on.length, 1, JSON.stringify(on));
  return on[0];
}

test("the focused pill alone carries the focus ring, and it starts on the open pill", () => {
  reset({ panelHidden: false, panel: "changes" });
  const panels = view();
  assert.deepEqual(lit(frame(panels.render(cx)), panels), []);
  cx.handle.focus();
  assert.equal(ringOn(panels), "panel-changes");
});

test("the ring is a halo outside the ringed pill or window button: its band sits in a margin of the same width pulled back, so no face moves or resizes, and it fits inside the pill capsule's padding", () => {
  for (const [shown, keys, expected] of [[MAC, [], "panel-changes"], [MAC, ["right"], "panel-browser"], [drawn("windows"), ["tab"], "minimize"], [drawn("linux"), ["tab"], "minimize"]]) {
    reset({ panelHidden: false, panel: "changes" });
    win = shown;
    const panels = view();
    const faces = (root) => controls(root).map((id) => JSON.stringify(face(find(root, id)).calls));
    const plain = panels.render(cx);
    cx.handle.focus();
    for (const keystroke of keys) key(panels, keystroke);
    const root = panels.render(cx);
    const id = ringOn(panels);
    assert.equal(id, expected, shown.platform);
    const ringed = find(root, id);
    const band = call(ringed, "border")[1];
    assert.ok(band > 0, shown.platform);
    assert.equal(call(ringed, "m")[1], -band, shown.platform);
    assert.equal(holds(ringed), cx.handle, shown.platform);
    assert.ok(call(ringed, "on_click"), shown.platform);
    assert.deepEqual(faces(root), faces(plain), shown.platform);
    assert.ok(call(find(root, "panel-capsule"), "px")[1] >= band, shown.platform);
  }
});

const parentOf = (el, target) => el?.kids?.includes(target) ? el : (el?.kids ?? []).reduce((found, kid) => found ?? parentOf(kid, target), null);

test("a ringed pill or window button beside a filled one keeps its whole band: its row spaces the faces at least the band apart, so the later neighbour's fill never covers the ring", () => {
  for (const [shown, keys, expected] of [[MAC, ["left"], "panel-files"], [drawn("linux"), ["tab"], "minimize"], [drawn("windows"), ["tab", "right"], "maximize"]]) {
    reset({ panelHidden: false, panel: "changes" });
    win = shown;
    const panels = view();
    cx.handle.focus();
    for (const keystroke of keys) key(panels, keystroke);
    const id = ringOn(panels);
    assert.equal(id, expected, shown.platform);
    const root = panels.render(cx);
    const ringed = find(root, id), row = parentOf(root, ringed);
    const band = call(ringed, "border")[1];
    const next = row.kids[row.kids.indexOf(ringed) + 1];
    assert.ok(band > 0, shown.platform);
    assert.ok(call(face(next), "bg") || call(face(next), "hover"), `${id}: its neighbour has no fill`);
    assert.ok(call(row, "gap")[1] >= band, `${id}: gap ${call(row, "gap")[1]} under band ${band}`);
  }
});

test("the side panel buttons' block is as wide as the pill capsule at its spacing, plus the glass after it", async () => {
  const { BLOCK } = await import("../mods/side-panels/group.js");
  reset({ panelHidden: false, panel: "changes" });
  win = MAC;
  const root = view().render(cx);
  const capsule = find(root, "panel-capsule");
  const faces = capsule.kids.reduce((sum, pill) => sum + call(face(pill), "w")[1], 0);
  const across = faces + call(capsule, "gap")[1] * (capsule.kids.length - 1) + 2 * call(capsule, "px")[1] + (call(capsule, "border_1") ? 2 : 0);
  assert.equal(capsule.kids.length, 4);
  assert.equal(BLOCK, across + call(find(root, "side-panels"), "pr")[1]);
});

test("the side panel buttons fill their block and centre the capsule in it from top to bottom, so it shares the block's centre with the window buttons", () => {
  reset({ panelHidden: false, panel: "changes" });
  win = MAC;
  const row = find(view().render(cx), "side-panels");
  assert.ok(call(row, "size_full"));
  assert.ok(call(row, "items_center"));
  assert.ok(find(row, "panel-capsule"));
});

test("when the keyboard leaves the pills, by pane.go, a click on another pane or Escape, the next frame draws no focus ring, with no render in between", () => {
  for (const shown of [MAC, drawn("windows")]) {
    for (const at of [[], ["tab"]]) {
      reset({ panelHidden: false, panel: "changes" });
      win = shown;
      const panels = view();
      cx.handle.focus();
      for (const keystroke of at) key(panels, keystroke);
      const root = panels.render(cx);
      assert.equal(lit(frame(root), panels).length, 1, `${shown.platform} ${at}`);
      cx.handle.focused = false;
      assert.deepEqual(lit(frame(root), panels), [], `${shown.platform} ${at}`);
    }
  }
});

test("every frame gives the keyboard handle to exactly one element inside the block that holds the keys, focused or not", () => {
  reset({ panelHidden: false, panel: "browser" });
  win = drawn("linux");
  const panels = view();
  for (const keystrokes of [[], ["right"], ["tab"], ["tab", "right"]]) {
    cx.handle.focused = false;
    const resting = panels.render(cx);
    assert.deepEqual(holders(resting), ["side-panel-keys"], `${keystrokes}`);
    cx.handle.focus();
    for (const keystroke of keystrokes) key(panels, keystroke);
    const root = panels.render(cx);
    assert.equal(call(root, "key_context")?.[1], BINDINGS[0].context);
    assert.equal(holders(root).length, 1, `${keystrokes}`);
    assert.equal(holds(find(root, holders(root)[0])), cx.handle);
    assert.equal(holders(root)[0], ringOn(panels), `${keystrokes}`);
  }
});

test("with no pills and no window buttons, the focused block still gives the keyboard handle to its key holder", () => {
  reset();
  node(tree, "work-body").children[0].children.pop();
  const panels = view();
  cx.handle.focus();
  const root = panels.render(cx);
  assert.deepEqual(controls(root), []);
  assert.deepEqual(holders(root), ["side-panel-keys"]);
});

async function deliver(command) {
  queue.shift()(command);
  await new Promise(setImmediate);
}

for (const platform of ["windows", "linux"]) {
  test(`on ${platform}, the window buttons come last in the block, after the pills, and each runs its window command`, () => {
    reset();
    win = drawn(platform);
    const root = view().render(cx);
    assert.deepEqual(controls(root), [...GROUP.map((id) => `panel-${id}`), ...WINDOW_BUTTONS.map(([id]) => id)]);
    for (const [id, command] of WINDOW_BUTTONS) {
      commands = [];
      call(find(root, id), "on_click")[1]({}, cx);
      assert.deepEqual(commands, [[command, undefined]], id);
    }
  });

  test(`on ${platform}, the block widens itself once to make room for the window buttons`, () => {
    reset();
    win = drawn(platform);
    const authored = node(tree, "side-panels").size.px;
    const panels = view();
    panels.render(cx);
    panels.render(cx);
    const resizes = commands.filter(([name]) => name === "layout.resize");
    assert.equal(resizes.length, 1);
    assert.equal(resizes[0][1].id, "side-panels");
    assert.ok(resizes[0][1].px > authored);
  });

  test(`on ${platform}, Tab goes from the pills to the window buttons and then to the tab row's first group, and Shift-Tab from the pills goes to the tab row's last group`, () => {
    reset({ panelHidden: false, panel: "changes" });
    win = drawn(platform);
    const panels = view();
    cx.handle.focus();
    assert.equal(ringOn(panels), "panel-changes");
    key(panels, "tab");
    assert.equal(ringOn(panels), "minimize");
    key(panels, "right");
    key(panels, "right");
    key(panels, "right");
    assert.equal(ringOn(panels), "close-window");
    commands = [];
    key(panels, "enter");
    assert.deepEqual(commands, [["window.close", undefined]]);
    commands = [];
    key(panels, "tab");
    assert.deepEqual(commands, [["sheet-tabs-browser.focus-first", undefined]]);
    key(panels, "shift-tab");
    assert.equal(ringOn(panels), "panel-changes");
    key(panels, "shift-tab");
    assert.deepEqual(commands, [["sheet-tabs-browser.focus-first", undefined], ["sheet-tabs-browser.focus-last", undefined]]);
  });
}

test("where the window draws its own buttons, the block draws none, does not resize, and Tab from the pills goes straight to the tab row's first group", () => {
  reset();
  const panels = view();
  const root = panels.render(cx);
  assert.deepEqual(controls(root), GROUP.map((id) => `panel-${id}`));
  assert.deepEqual(commands.filter(([name]) => name === "layout.resize"), []);
  cx.handle.focus();
  key(panels, "tab");
  assert.deepEqual(commands, [["sheet-tabs-browser.focus-first", undefined]]);
});

test("the focus-last command puts the keyboard on the window buttons when they show, and on the pills when they do not", async () => {
  for (const [shown, want] of [[drawn("windows"), "minimize"], [MAC, "panel-pull-requests"]]) {
    reset({ panelHidden: false, panel: "pull-requests" });
    win = shown;
    const panels = view();
    await deliver("focus-last");
    assert.equal(cx.handle.is_focused(), true);
    assert.equal(ringOn(panels), want, shown.platform);
  }
});

test("the palette's focus command puts the keyboard on the open pill, and no other command takes focus", async () => {
  reset({ panelHidden: false, panel: "browser" });
  win = drawn("windows");
  const panels = view();
  await deliver("refresh");
  assert.equal(cx.handle.is_focused(), false);
  await deliver("focus");
  assert.equal(cx.handle.is_focused(), true);
  assert.equal(ringOn(panels), "panel-browser");
  key(panels, "tab");
  await deliver("focus");
  assert.equal(ringOn(panels), "panel-browser");
});

async function unbound() {
  const { default: Fresh } = await import("../mods/side-panels/main.js?bind-fails");
  cx = makeCx({ bind: () => { throw new Error("no keymap"); } });
  const panels = new Fresh();
  panels.init(null, cx);
  return panels;
}

const keyDown = (root, keystroke) => call(find(root, "side-panels"), "on_key_down")[1]({ keystroke, key: keystroke }, cx);

function typed(root, keystroke) {
  keyDown(root, keystroke);
  const holder = find(root, holders(root)[0]);
  const click = holds(holder)?.is_focused() && (keystroke === "enter" || keystroke === "space") && call(holder, "on_click");
  if (click) click[1]({}, cx);
}

test("when binding the keys fails, the keys still move between the pills, Enter and Space open and close a pill once per press, and Escape leaves down", async () => {
  reset();
  const panels = await unbound();
  cx.handle.focus();
  typed(panels.render(cx), "right");
  typed(panels.render(cx), "enter");
  assert.deepEqual(open(), ["changes"]);
  assert.deepEqual(commands.filter(([name]) => name === "layout.show").length, 1);
  commands = [];
  typed(panels.render(cx), "space");
  assert.deepEqual(open(), []);
  assert.deepEqual(commands, [["layout.hide", { id: "panel" }]]);
  commands = [];
  typed(panels.render(cx), "x");
  typed(panels.render(cx), "escape");
  assert.deepEqual(commands, [["pane.go", { direction: "down" }]]);
});

test("when binding the keys fails, Enter and Space on a pill or window button that holds the keyboard leave the activation to its click", async () => {
  for (const [keystrokes, id, command] of [[[], "panel-changes", "layout.hide"], [["tab"], "minimize", "window.minimize"]]) {
    for (const keystroke of ["enter", "space"]) {
      reset({ panelHidden: false, panel: "changes" });
      win = drawn("linux");
      const panels = await unbound();
      cx.handle.focus();
      for (const move of keystrokes) typed(panels.render(cx), move);
      const root = panels.render(cx);
      assert.deepEqual(holders(root), [id]);
      assert.ok(call(find(root, id), "on_click"), id);
      commands = [];
      keyDown(root, keystroke);
      assert.deepEqual(commands, [], `${id} ${keystroke}`);
      call(find(root, id), "on_click")[1]({}, cx);
      assert.deepEqual(commands.map(([name]) => name), [command], `${id} ${keystroke}`);
    }
  }
});

test("when binding the keys fails and the keyboard lands on the key holder before a frame rings a button, Enter activates once from the key handler", async () => {
  reset({ panelHidden: false, panel: "changes" });
  win = drawn("linux");
  const panels = await unbound();
  const root = panels.render(cx);
  await deliver("focus-last");
  assert.deepEqual(holders(root), ["side-panel-keys"]);
  assert.equal(call(find(root, "side-panel-keys"), "on_click"), undefined);
  commands = [];
  typed(root, "enter");
  assert.deepEqual(commands, [["window.minimize", undefined]]);
});

test("with the keys bound, the key handler leaves every key to the bound actions, so one press acts once", () => {
  reset();
  const panels = view();
  cx.handle.focus();
  const keyDown = (keystroke) => call(find(panels.render(cx), "side-panels"), "on_key_down")[1]({ keystroke, key: keystroke }, cx);
  keyDown("right");
  keyDown("enter");
  keyDown("escape");
  assert.deepEqual(open(), []);
  assert.deepEqual(commands, []);
});

test("switching to a space whose saved choice the layout no longer offers opens nothing, sends nothing and keeps the saved choice", () => {
  for (const [shape, choice] of [[{ stacked: ["files", "changes"] }, "browser"], [{ card: false }, "pull-requests"]]) {
    reset(shape);
    stored.set("panels", JSON.stringify({ s2: choice }));
    const panels = view();
    commands = [];
    space = "s2";
    panels.render(cx);
    panels.render(cx);
    assert.deepEqual(open(), [], choice);
    assert.deepEqual(commands, [], choice);
    assert.equal(saved().s2, choice);
  }
});

test("when the layout never applies a press, the pills follow the real state once the wait runs out", () => {
  reset();
  const panels = view();
  const closed = spoken(find(panels.render(cx), "panel-files"));
  lagging = true;
  click(panels, "files");
  assert.notEqual(spoken(find(panels.render(cx), "panel-files")), closed);
  for (const { fire } of timers.splice(0)) fire(cx);
  assert.equal(spoken(find(panels.render(cx), "panel-files")), closed);
});

test("the wait from an earlier press runs out without clearing a newer press that is still pending", () => {
  reset();
  const panels = view();
  const closed = spoken(find(panels.render(cx), "panel-changes"));
  lagging = true;
  click(panels, "files");
  click(panels, "changes");
  const [earlier, newer] = timers.splice(0).map(({ fire }) => fire);
  earlier(cx);
  assert.notEqual(spoken(find(panels.render(cx), "panel-changes")), closed);
  newer(cx);
  assert.equal(spoken(find(panels.render(cx), "panel-changes")), closed);
});

test("with no active space the row renders, a press saves nothing, and the first space that becomes active gets no repair", () => {
  reset();
  stored.set("panels", JSON.stringify({ s1: "changes" }));
  space = null;
  const panels = view();
  click(panels, "files");
  assert.deepEqual(open(), ["files"]);
  assert.deepEqual(saved(), { s1: "changes" });
  commands = [];
  space = "s1";
  panels.render(cx);
  panels.render(cx);
  assert.deepEqual(commands, []);
  assert.deepEqual(open(), ["files"]);
});

test("with no press, the row sends no layout command across a first render, a re-render, a switch to a space whose saved choice is already shown, and a mod reload", async () => {
  const { BLOCK, captionsWidth } = await import("../mods/side-panels/group.js");
  const cases = [
    [{}, null, MAC],
    [{ panelHidden: false, panel: "changes" }, "changes", MAC],
    [{ panelHidden: false, panel: "pull-requests" }, "pull-requests", MAC],
    [{ panelHidden: false, panel: "browser" }, "browser", drawn("windows")],
  ];
  for (const [shape, choice, shown] of cases) {
    reset(shape);
    win = shown;
    node(tree, "side-panels").size = { px: BLOCK + captionsWidth(shown.platform) };
    stored.set("panels", JSON.stringify({ s1: choice, s2: choice }));
    const panels = view();
    panels.render(cx);
    space = "s2";
    panels.render(cx);
    panels.render(cx);
    const { default: Reloaded } = await import(`../mods/side-panels/main.js?reload-${commands.length}-${choice}`);
    const again = new Reloaded();
    again.init(null, cx);
    again.render(cx);
    again.render(cx);
    assert.deepEqual(commands, [], `${choice} on ${shown.platform}`);
  }
});

test("no press sends a command and then its opposite, or a command for a node already in the asked state", () => {
  for (const from of [null, ...GROUP]) {
    for (const id of GROUP) {
      reset();
      const panels = view();
      if (from) click(panels, from);
      const before = JSON.stringify(tree);
      commands = [];
      click(panels, id);
      const asked = commands.filter(([name]) => name === "layout.show" || name === "layout.hide").map(([name, args]) => args.id);
      assert.deepEqual(asked.filter((n, i) => asked.indexOf(n) !== i), [], `${from} then ${id}`);
      const was = JSON.parse(before);
      for (const [name, args] of commands) {
        if (name === "layout.show") assert.equal(node(was, args.id).hidden, true, `${from} then ${id}: show ${args.id}`);
        if (name === "layout.hide") assert.notEqual(node(was, args.id).hidden, true, `${from} then ${id}: hide ${args.id}`);
        if (name === "layout.select") assert.notEqual(node(was, args.stack).active, args.child, `${from} then ${id}: select ${args.child}`);
      }
    }
  }
});

const SHEET_SIZING = ["layout.show", "layout.hide", "layout.toggle", "layout.resize"];

test("switching from any open panel to any other, by press or by space, only selects the stack child, so the panel keeps its width and the sheet never resizes", () => {
  for (const from of GROUP) {
    for (const to of GROUP.filter((id) => id !== from)) {
      reset();
      const panels = view();
      click(panels, from);
      commands = [];
      click(panels, to);
      assert.deepEqual(commands, [["layout.select", { stack: "panel-body", child: to }]], `${from} then ${to}`);
      assert.deepEqual(open(), [to], `${from} then ${to}`);

      reset({ panelHidden: false, panel: from });
      stored.set("panels", JSON.stringify({ s1: from, s2: to }));
      const spaced = view();
      space = "s2";
      spaced.render(cx);
      spaced.render(cx);
      assert.deepEqual(commands.filter(([name]) => SHEET_SIZING.includes(name)), [], `space ${from} then ${to}`);
      assert.deepEqual(open(), [to], `space ${from} then ${to}`);
    }
  }
});

test("after the panel is dragged to a new width, every panel opens and switches at that width, with no command that sizes a node", () => {
  reset();
  const panels = view();
  node(tree, "panel").size = { px: 512 };
  for (const id of [...GROUP, "files", "pull-requests", "pull-requests"]) click(panels, id);
  assert.deepEqual(commands.filter(([name]) => name === "layout.resize"), []);
  assert.deepEqual(node(tree, "panel").size, { px: 512 });
  assert.deepEqual(new Set(commands.flatMap(([, args]) => args.id ?? [])), new Set(["panel"]));
});

function gripView() {
  placed = { grip: true };
  const grip = new SidePanels();
  grip.init(null, cx);
  placed = null;
  return grip;
}

const gripHandler = (grip, name, arg) => {
  const found = call(grip.render(cx), name, arg);
  return found[found.length - 1];
};
const gripBar = (grip) => Boolean(find(grip.render(cx), "side-panel-grip-bar"));
const gripPress = (grip, x, width = GRIP.size.px) => gripHandler(grip, "on_mouse_down", "left")({ position: { x, y: 300 }, button: "left", ...(width ? { bounds: { x: 0, y: 0, width, height: 600 } } : {}) }, cx);
const gripMove = (grip, x, held = true) => gripHandler(grip, "on_window_mouse_move")({ position: { x, y: 300 }, ...(held ? { pressed_button: "left" } : {}) }, cx);
const gripRelease = (grip) => gripHandler(grip, "on_window_mouse_up", "left")({ position: { x: 0, y: 0 }, button: "left" }, cx);
const resizes = () => commands.filter(([name]) => name === "layout.resize").map(([, args]) => [args.id, args.px]);
const START = 378, MIN = 290, MAX = 910;

test("the grip copy draws only the grip: no pills, no window buttons, the left-right resize cursor, and no bar at rest", () => {
  reset({ panelHidden: false });
  win = drawn("windows");
  view();
  const grip = gripView();
  const root = grip.render(cx);
  assert.deepEqual(controls(root), []);
  assert.ok(call(root, "cursor_col_resize"));
  assert.equal(gripBar(grip), false);
});

test("with the pills and the grip both placed, neither sends a layout command across renders and a space switch, and only the pills widen their own block once", async () => {
  const { BLOCK, captionsWidth } = await import("../mods/side-panels/group.js");
  for (const gripFirst of [false, true]) {
    reset({ panelHidden: false, panel: "changes", gripFirst });
    stored.set("panels", JSON.stringify({ s1: "changes", s2: "changes" }));
    win = drawn("windows");
    cx = makeCx();
    const grip = new SidePanels();
    placed = { grip: true };
    grip.init(null, cx);
    placed = null;
    assert.equal(queue.length, 1, "the grip waits for one command at a time");
    const pills = new SidePanels();
    pills.init(null, cx);
    for (const copy of [grip, pills, grip, pills]) copy.render(cx);
    space = "s2";
    for (const copy of [grip, pills, grip, pills]) copy.render(cx);
    assert.deepEqual(commands, [["layout.resize", { id: "side-panels", px: BLOCK + captionsWidth("windows") }]], `grip first: ${gripFirst}`);
  }
});

test("hovering the grip shows the bar in the foreground colour, and leaving it hides the bar again, with no command", () => {
  reset({ panelHidden: false });
  cx = makeCx();
  const grip = gripView();
  gripHandler(grip, "on_hover")(true, cx);
  assert.equal(gripBar(grip), true);
  assert.equal(call(find(grip.render(cx), "side-panel-grip-bar"), "bg")[1], theme.foreground);
  gripHandler(grip, "on_hover")(false, cx);
  assert.equal(gripBar(grip), false);
  assert.deepEqual(commands, []);
});

test("a press on the grip alone sends nothing, and pointer moves with no press in the grip send nothing", () => {
  reset({ panelHidden: false });
  cx = makeCx();
  let stopped = false;
  cx.stop_propagation = () => { stopped = true; };
  const grip = gripView();
  gripMove(grip, 400);
  gripPress(grip, 500);
  assert.equal(stopped, true);
  assert.deepEqual(commands, []);
});

test("dragging the grip left widens the panel and dragging right narrows it, following the pointer outside the grip", () => {
  reset({ panelHidden: false });
  cx = makeCx();
  const grip = gripView();
  gripPress(grip, 500);
  gripMove(grip, 450);
  gripMove(grip, 520);
  assert.deepEqual(resizes(), [["panel", START + 50], ["panel", START - 20]]);
});

test("a drag keeps the panel within its min and max, and sends nothing while it stays pinned at a limit", () => {
  reset({ panelHidden: false });
  cx = makeCx();
  const grip = gripView();
  gripPress(grip, 500);
  for (const x of [-2000, -3000, 4000, 5000]) gripMove(grip, x);
  assert.deepEqual(resizes(), [["panel", MAX], ["panel", MIN]]);
});

test("under UI zoom the panel follows the pointer: a move counts in layout px, measured from the grip's drawn width", () => {
  reset({ panelHidden: false });
  cx = makeCx();
  const grip = gripView();
  gripPress(grip, 500, GRIP.size.px * 1.25);
  gripMove(grip, 450);
  gripMove(grip, 550);
  assert.deepEqual(resizes(), [["panel", START + 40], ["panel", START - 40]]);
});

test("the bar stays while dragging after the pointer leaves the grip, and the drag ends on release or on a move with no button held", () => {
  reset({ panelHidden: false });
  cx = makeCx();
  const grip = gripView();
  gripHandler(grip, "on_hover")(true, cx);
  gripPress(grip, 500);
  gripHandler(grip, "on_hover")(false, cx);
  assert.equal(gripBar(grip), true);
  gripMove(grip, 480);
  gripRelease(grip);
  assert.equal(gripBar(grip), false);
  gripMove(grip, 400);
  gripPress(grip, 500);
  gripMove(grip, 300, false);
  gripMove(grip, 200);
  assert.deepEqual(resizes(), [["panel", START + 20]]);
  assert.equal(gripBar(grip), false);
});

test("a press the grip cannot measure, or on a panel without a px size, a min or a max, starts no drag", () => {
  const shapes = [{ size: { weight: 1 } }, { min: undefined }, { max: undefined }, { min: MAX, max: MIN }];
  for (const patch of shapes) {
    reset({ panelHidden: false });
    cx = makeCx();
    Object.assign(node(tree, "panel"), patch);
    const grip = gripView();
    gripPress(grip, 500);
    gripMove(grip, 400);
    assert.deepEqual(commands, [], JSON.stringify(patch));
  }
  reset({ panelHidden: false });
  cx = makeCx();
  const unpainted = gripView();
  gripPress(unpainted, 500, 0);
  gripMove(unpainted, 400);
  node(tree, "panel").children.shift();
  const gripless = gripView();
  gripPress(gripless, 500);
  gripMove(gripless, 400);
  assert.deepEqual(commands, []);
});

const settle = () => new Promise(setImmediate);
const fireTimers = () => { for (const { fire } of timers.splice(0)) fire(cx); };

function landingCopies(gripFirst) {
  reset({ panelHidden: false, panel: "changes" });
  cx = makeCx();
  const copies = {};
  for (const name of gripFirst ? ["grip", "pills"] : ["pills", "grip"]) {
    const copy = name === "grip" ? gripView() : new SidePanels();
    if (name === "pills") copy.init(null, cx);
    copies[name] = { copy, waits: queue.at(-1) };
  }
  for (const { copy } of Object.values(copies)) copy.render(cx);
  commands = [];
  return copies;
}

async function send(copies, names, command) {
  for (const name of names) {
    const { waits } = copies[name];
    queue.splice(queue.indexOf(waits), 1);
    waits(command);
    await settle();
    copies[name].waits = queue.at(-1);
  }
}

const ORDERS = [["grip", "pills"], ["pills", "grip"]];

test("when pane.go gives the grip the keyboard, the grip hands it on to the left once, with no layout command", async () => {
  for (const gripFirst of [false, true]) {
    const copies = landingCopies(gripFirst);
    await send(copies, ["grip"], "focus");
    assert.deepEqual(commands, [], `grip first: ${gripFirst}`);
    fireTimers();
    assert.deepEqual(commands, [["pane.go", { direction: "left" }]], `grip first: ${gripFirst}`);
    assert.equal(cx.handle.is_focused(), false);
    assert.equal(queue.length, 2, "the grip waits for its next command");
    fireTimers();
    assert.equal(commands.length, 1, "the grip hands on once");
  }
});

test("a focus command that reaches every copy, as the palette and Tab out of the tab row send it, leaves the keyboard on the pills and the grip sends nothing", async () => {
  for (const gripFirst of [false, true]) {
    for (const order of ORDERS) {
      const copies = landingCopies(gripFirst);
      await send(copies, order, "focus");
      fireTimers();
      assert.equal(cx.handle.is_focused(), true, `${order}`);
      assert.deepEqual(commands, [], `${order}`);
    }
  }
});

test("when the pills move the keyboard on with Tab, Shift-Tab or Escape before the grip's wait runs out, the grip still sends nothing", async () => {
  const moves = [["tab", ["sheet-tabs-browser.focus-first", undefined]], ["shift-tab", ["sheet-tabs-browser.focus-last", undefined]], ["escape", ["pane.go", { direction: "down" }]]];
  for (const [keystroke, sent] of moves) {
    for (const order of ORDERS) {
      const copies = landingCopies(false);
      await send(copies, order, "focus");
      key(copies.pills.copy, keystroke);
      cx.handle.focused = false;
      fireTimers();
      assert.deepEqual(commands, [sent], `${keystroke}, ${order}`);
    }
  }
});

test("a broadcast focus pairs with one landing only: a later pane.go onto the grip is handed on again", async () => {
  for (const order of ORDERS) {
    const copies = landingCopies(false);
    await send(copies, order, "focus");
    fireTimers();
    await send(copies, ["grip"], "focus");
    fireTimers();
    assert.deepEqual(commands, [["pane.go", { direction: "left" }]], `${order}`);
  }
});

test("a pills copy that closed while it held a focus mark no longer stops the grip from handing the keyboard on", async () => {
  const copies = landingCopies(false);
  await send(copies, ["pills"], "focus");
  await copies.pills.copy.close();
  timers.splice(0);
  await send(copies, ["grip"], "focus");
  fireTimers();
  assert.deepEqual(commands, [["pane.go", { direction: "left" }]]);
});

test("a grip copy that closed while it waited to hand on does not swallow the pills' next focus", async () => {
  const copies = landingCopies(false);
  await send(copies, ["grip"], "focus");
  await copies.grip.copy.close();
  timers.splice(0);
  copies.grip = { copy: gripView(), waits: queue.at(-1) };
  await send(copies, ["pills", "grip"], "focus");
  fireTimers();
  assert.deepEqual(commands, []);
  assert.equal(cx.handle.is_focused(), true);
});

test("the grip's hand-off wait and the pills' landing mark each last the 100ms pairing window", async () => {
  const copies = landingCopies(false);
  await send(copies, ["grip"], "focus");
  assert.deepEqual(timers.map(({ ms }) => ms), [100]);
  fireTimers();
  await send(copies, ["pills"], "focus");
  assert.deepEqual(timers.map(({ ms }) => ms), [100]);
});

test("a grip copy that closed while it waited to hand on sends no pane.go when its wait runs out", async () => {
  const copies = landingCopies(false);
  await send(copies, ["grip"], "focus");
  await copies.grip.copy.close();
  fireTimers();
  assert.deepEqual(commands, []);
});

test("the grip hands nothing on for a command other than focus", async () => {
  const copies = landingCopies(false);
  await send(copies, ["grip"], "focus-last");
  for (const command of ["refresh", "leave"]) await send(copies, ["grip"], command);
  fireTimers();
  assert.deepEqual(commands, []);
  assert.equal(cx.handle.is_focused(), false);
});
