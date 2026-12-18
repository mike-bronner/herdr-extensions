import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const element = `const el = (kind, arg) => {
  const node = { kind, arg, kids: [], ids: [], calls: [] };
  const e = new Proxy(node, { get(t, name) {
    if (name in t) return t[name];
    if (name === "then") return undefined;
    return (...a) => {
      t.calls.push([name, ...a]);
      if (name === "id") t.ids.push(a[0]);
      if (name === "child") t.kids.push(a[0]);
      if (name === "children") t.kids.push(...a[0]);
      if (name === "when" && a[0]) return a[1](e);
      if (name === "hover") a[0](el("style"));
      return e;
    };
  } });
  return e;
};`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => el('div'); export const svg = (path) => el('svg', path);`,
  "gpui-base": `${element} export const h_flex = () => el('h_flex');`,
  herdr: ["spaces", "checking", "run", "theme", "shared", "layout", "window", "nextCommand"]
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
const { BINDINGS, openFill } = await import("../mods/side-panels/group.js");

const COLORS = ["background", "surface", "foreground", "muted", "accent", "raised", "hover", "selected", "border"];
const theme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i + 1).padStart(6, "0")}`]));
const STACKED = ["files", "changes", "browser"];
const GROUP = [...STACKED, "pull-requests"];

function glass({ panel = "files", panelHidden = true, cardHidden = false, card = true, gap = true, gapHidden = cardHidden, stacked = STACKED } = {}) {
  return {
    id: "root",
    type: "row",
    children: [
      { id: "sidebar", type: "column", size: { px: 268 }, children: [] },
      { id: "work", type: "column", children: [
        { id: "top-bar", type: "row", children: [
          { id: "tabs", type: "block", content: { mod: "sheet-tabs-browser", props: { style: "toolbar" } } },
          { id: "side-panels", type: "block", size: { px: 156 }, content: { mod: "side-panels" } },
        ] },
        { id: "work-body", type: "row", children: [
          { id: "sheet-split", type: "row", gap: 10, children: [
            { id: "sheet", type: "row", children: [
              { id: "main", type: "block", content: { tab: "active" } },
            ] },
            { id: "panel", type: "column", hidden: panelHidden, children: [
              { id: "panel-body", type: "stack", active: panel, children: stacked.map((id) => ({ id, type: "block", content: { mod: id } })) },
            ] },
          ] },
          ...(card && gap ? [{ id: "pull-requests-gap", type: "row", hidden: gapHidden, children: [] }] : []),
          ...(card ? [{ id: "pull-requests", type: "block", hidden: cardHidden, content: { mod: "branch-pr" } }] : []),
        ] },
      ] },
    ],
  };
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

let host, tree, commands, space, lagging, timers, queue, win;
function reset(shape) {
  stored = new Map();
  commands = [];
  timers = [];
  queue = [];
  win = MAC;
  space = "s1";
  lagging = false;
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
  };
  globalThis.host = host;
}
beforeEach(() => reset());

function makeCx({ bind } = {}) {
  const handle = { focused: false, focus() { this.focused = true; }, is_focused() { return this.focused; } };
  const cx = {
    handle,
    timer: { after: (_ms, fire) => timers.push(fire) },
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
  const shown = [];
  if (!node(tree, "panel").hidden) shown.push(node(tree, "panel-body").active);
  if (node(tree, "pull-requests") && !node(tree, "pull-requests").hidden) shown.push("pull-requests");
  return shown;
}

const press = (el, id) => call(find(el, `panel-${id}`), "on_click")[1]({}, cx);

function click(panels, id) {
  press(panels.render(cx), id);
  panels.render(cx);
}

function key(panels, keystroke) {
  const { action } = BINDINGS.find((b) => b.keystroke === keystroke);
  call(find(panels.render(cx), "side-panel-keys"), "on_action", action)[2]({ action }, cx);
}

const saved = () => JSON.parse(stored.get("panels") ?? "{}");

test("a Pull requests pill follows the panel pills when the layout has a pull-requests card", () => {
  assert.deepEqual(pills(view().render(cx)), GROUP.map((id) => `panel-${id}`));
});

test("a layout with no pull-requests card shows no Pull requests pill", () => {
  reset({ card: false });
  assert.deepEqual(pills(view().render(cx)), STACKED.map((id) => `panel-${id}`));
});

test("the Pull requests pill shows the pull-requests card, with its gap, and closes the open panel", () => {
  reset({ panelHidden: false, panel: "changes", cardHidden: true });
  click(view(), "pull-requests");
  assert.deepEqual(open(), ["pull-requests"]);
  assert.equal(node(tree, "pull-requests-gap").hidden, false);
});

test("opening any panel closes the pull-requests card and its gap", () => {
  for (const id of STACKED) {
    reset();
    click(view(), id);
    assert.deepEqual(open(), [id], id);
    assert.equal(node(tree, "pull-requests-gap").hidden, true, id);
  }
});

test("switching to a space with no saved choice while a panel is open closes the panel", () => {
  reset({ cardHidden: true });
  const panels = view();
  click(panels, "changes");
  space = "s2";
  panels.render(cx);
  panels.render(cx);
  assert.deepEqual(open(), []);
});

test("every click leaves at most one side panel open, and a second click on the open pill closes it", () => {
  reset({ cardHidden: true });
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
  assert.equal(node(tree, "pull-requests-gap").hidden, true);
});

test("two clicks with no render between them leave exactly one side panel open, and a second click on the same pill closes it", () => {
  for (const [first, second] of [["files", "pull-requests"], ["pull-requests", "changes"], ["changes", "browser"]]) {
    reset({ cardHidden: true });
    const panels = view();
    const row = panels.render(cx);
    press(row, first);
    press(row, second);
    panels.render(cx);
    assert.deepEqual(open(), [second], `${first} then ${second}`);
  }
  for (const id of GROUP) {
    reset({ cardHidden: true });
    const panels = view();
    const row = panels.render(cx);
    press(row, id);
    press(row, id);
    panels.render(cx);
    assert.deepEqual(open(), [], id);
  }
});

test("while the layout has not yet applied a click, the next click still closes what the first one opened", () => {
  reset({ cardHidden: true });
  const panels = view();
  lagging = true;
  click(panels, "files");
  click(panels, "pull-requests");
  assert.deepEqual(commands.filter(([name, args]) => name === "layout.hide" && args.id === "panel"), [["layout.hide", { id: "panel" }]]);
});

test("only the open pill says it is shown", () => {
  for (const id of GROUP) {
    reset({ cardHidden: true });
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
    reset({ cardHidden: true });
    const panels = view();
    click(panels, id);
    const root = panels.render(cx);
    const pill = (other) => find(root, `panel-${other}`);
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
  reset({ cardHidden: true });
  const glassy = { ...theme, background: `${theme.background}00` };
  host.theme = () => glassy;
  const panels = view();
  click(panels, "changes");
  const root = panels.render(cx);
  assert.equal(call(find(root, "panel-changes"), "bg")[1], openFill(glassy));
  assert.notEqual(openFill(glassy), glassy.background);
});

test("every closed pill answers the pointer, and the open pill keeps its own fill under it, as the selected tab does", () => {
  for (const id of GROUP) {
    reset({ cardHidden: true });
    const panels = view();
    click(panels, id);
    const root = panels.render(cx);
    assert.deepEqual(GROUP.map((other) => Boolean(call(find(root, `panel-${other}`), "hover"))), GROUP.map((other) => other !== id), id);
  }
});

test("a layout that opens a panel and the pull-requests card together keeps only the panel", () => {
  reset({ panelHidden: false, panel: "browser", cardHidden: false });
  view().render(cx);
  assert.deepEqual(open(), ["browser"]);
});

test("a layout that starts with both open, in a space that saved the card, keeps only the panel and saves the panel as the space's choice", () => {
  reset({ panelHidden: false, panel: "changes", cardHidden: false });
  stored.set("panels", JSON.stringify({ s1: "pull-requests" }));
  const panels = view();
  panels.render(cx);
  assert.deepEqual(open(), ["changes"]);
  assert.equal(saved().s1, "changes");
});

test("while both stay open, the repair that keeps the panel is sent once, however often the row renders", () => {
  reset({ panelHidden: false, panel: "files", cardHidden: false });
  lagging = true;
  const panels = view();
  const first = [...commands];
  panels.render(cx);
  for (const fire of timers.splice(0)) fire(cx);
  panels.render(cx);
  panels.render(cx);
  assert.ok(first.some(([name, args]) => name === "layout.hide" && args.id === "pull-requests"));
  assert.deepEqual(commands, first);
});

test("a card with no gap node opens and closes, and no command names a node the layout lacks", () => {
  reset({ gap: false, cardHidden: true });
  const panels = view();
  for (const id of ["pull-requests", "files", "pull-requests", "pull-requests"]) click(panels, id);
  assert.deepEqual(open(), []);
  const ids = commands.map(([, args]) => args.id ?? args.stack);
  assert.ok(ids.includes("pull-requests"));
  assert.deepEqual(ids.filter((id) => !node(tree, id)), []);
});

test("switching to a space with no saved choice while the card is open closes the card and its gap", () => {
  reset({ cardHidden: true });
  const panels = view();
  click(panels, "pull-requests");
  space = "s2";
  panels.render(cx);
  panels.render(cx);
  assert.deepEqual(open(), []);
  assert.equal(node(tree, "pull-requests-gap").hidden, true);
});

test("switching to a space that last showed the pull-requests card shows it again, and the other space gets its own panel back", () => {
  reset({ cardHidden: true });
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
  reset({ panelHidden: false, panel: "files", cardHidden: true });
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

test("the focused pill alone carries the focus ring, and it starts on the open pill", () => {
  reset({ panelHidden: false, panel: "changes", cardHidden: true });
  const panels = view();
  const plain = panels.render(cx);
  cx.handle.focus();
  const ringed = panels.render(cx);
  const looks = (root, id) => JSON.stringify(call(find(root, `panel-${id}`), "border_color"));
  assert.deepEqual(GROUP.filter((id) => looks(plain, id) !== looks(ringed, id)), ["changes"]);
});

const ids = (el) => [...(el?.ids ?? []), ...(el?.kids ?? []).flatMap(ids)];
const controls = (el) => ids(el).filter((id) => id.startsWith("panel-") && id !== "panel-capsule" || WINDOW_BUTTONS.some(([button]) => button === id));

function ringOn(panels) {
  const ringed = panels.render(cx);
  cx.handle.focused = false;
  const plain = panels.render(cx);
  cx.handle.focused = true;
  const looks = (root, id) => JSON.stringify(call(find(root, id), "border_color"));
  const on = controls(ringed).filter((id) => looks(ringed, id) !== looks(plain, id));
  assert.equal(on.length, 1, JSON.stringify(on));
  return on[0];
}

async function deliver(command) {
  queue.shift()(command);
  await new Promise(setImmediate);
}

for (const platform of ["windows", "linux"]) {
  test(`on ${platform}, the window buttons come last in the block, after the pills, and each runs its window command`, () => {
    reset({ cardHidden: true });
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
    reset({ cardHidden: true });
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
    reset({ panelHidden: false, panel: "changes", cardHidden: true });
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
  reset({ cardHidden: true });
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
    reset({ cardHidden: false });
    win = shown;
    const panels = view();
    await deliver("focus-last");
    assert.equal(cx.handle.is_focused(), true);
    assert.equal(ringOn(panels), want, shown.platform);
  }
});

test("the palette's focus command puts the keyboard on the open pill, and no other command takes focus", async () => {
  reset({ panelHidden: false, panel: "browser", cardHidden: true });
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

test("when binding the keys fails, the key handler still moves between the pills, opens one, and leaves down", async () => {
  const { default: Fresh } = await import("../mods/side-panels/main.js?bind-fails");
  reset({ cardHidden: true });
  cx = makeCx({ bind: () => { throw new Error("no keymap"); } });
  const panels = new Fresh();
  panels.init(null, cx);
  cx.handle.focus();
  const keyDown = (keystroke) => call(find(panels.render(cx), "side-panel-keys"), "on_key_down")[1]({ keystroke, key: keystroke }, cx);
  keyDown("right");
  keyDown("enter");
  assert.deepEqual(open(), ["changes"]);
  commands = [];
  keyDown("x");
  keyDown("escape");
  assert.deepEqual(commands, [["pane.go", { direction: "down" }]]);
});

test("with the keys bound, the key handler leaves every key to the bound actions, so one press acts once", () => {
  reset({ cardHidden: true });
  const panels = view();
  cx.handle.focus();
  const keyDown = (keystroke) => call(find(panels.render(cx), "side-panel-keys"), "on_key_down")[1]({ keystroke, key: keystroke }, cx);
  keyDown("right");
  keyDown("enter");
  keyDown("escape");
  assert.deepEqual(open(), []);
  assert.deepEqual(commands, []);
});

test("switching to a space whose saved choice the layout no longer offers opens nothing, sends nothing and keeps the saved choice", () => {
  for (const [shape, choice] of [[{ stacked: ["files", "changes"], cardHidden: true }, "browser"], [{ card: false }, "pull-requests"]]) {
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

test("switching to a space while the layout shows both the panel and the card sends the repair once, however often the row renders", () => {
  reset({ cardHidden: true });
  stored.set("panels", JSON.stringify({ s2: "changes" }));
  const panels = view();
  lagging = true;
  node(tree, "panel").hidden = false;
  node(tree, "pull-requests").hidden = false;
  node(tree, "pull-requests-gap").hidden = false;
  commands = [];
  space = "s2";
  for (let i = 0; i < 3; i++) {
    panels.render(cx);
    for (const fire of timers.splice(0)) fire(cx);
  }
  const repairs = commands.filter(([name, args]) => name === "layout.hide" && args.id === "pull-requests");
  assert.equal(repairs.length, 1);
  assert.ok(commands.some(([name, args]) => name === "layout.select" && args.child === "changes"));
});

test("when the layout never applies a press, the pills follow the real state once the wait runs out", () => {
  reset({ cardHidden: true });
  const panels = view();
  const closed = spoken(find(panels.render(cx), "panel-files"));
  lagging = true;
  click(panels, "files");
  assert.notEqual(spoken(find(panels.render(cx), "panel-files")), closed);
  for (const fire of timers.splice(0)) fire(cx);
  assert.equal(spoken(find(panels.render(cx), "panel-files")), closed);
});

test("the wait from an earlier press runs out without clearing a newer press that is still pending", () => {
  reset({ cardHidden: true });
  const panels = view();
  const closed = spoken(find(panels.render(cx), "panel-changes"));
  lagging = true;
  click(panels, "files");
  click(panels, "changes");
  const [earlier, newer] = timers.splice(0);
  earlier(cx);
  assert.notEqual(spoken(find(panels.render(cx), "panel-changes")), closed);
  newer(cx);
  assert.equal(spoken(find(panels.render(cx), "panel-changes")), closed);
});

test("with no active space the row renders, a press saves nothing, and the first space that becomes active gets no repair", () => {
  reset({ cardHidden: true });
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

test("a layout that shows the pull-requests card but not its gap shows the gap at the first render, and sends it once while the layout lags", () => {
  reset({ cardHidden: false, gapHidden: true });
  view();
  assert.deepEqual(commands, [["layout.show", { id: "pull-requests-gap" }]]);
  assert.equal(node(tree, "pull-requests-gap").hidden, false);
  reset({ cardHidden: false, gapHidden: true });
  lagging = true;
  const lagged = view();
  lagged.render(cx);
  lagged.render(cx);
  assert.deepEqual(commands, [["layout.show", { id: "pull-requests-gap" }]]);
});

test("a switch to a space whose saved choice is the shown card brings a hidden gap back in step with the card", () => {
  reset({ cardHidden: false });
  stored.set("panels", JSON.stringify({ s1: "pull-requests", s2: "pull-requests" }));
  const panels = view();
  node(tree, "pull-requests-gap").hidden = true;
  commands = [];
  space = "s2";
  panels.render(cx);
  panels.render(cx);
  assert.deepEqual(commands, [["layout.show", { id: "pull-requests-gap" }]]);
  assert.deepEqual(open(), ["pull-requests"]);
});

test("with no press, the row sends no layout command across a first render, a re-render, a switch to a space whose saved choice is already shown, and a mod reload", async () => {
  const { BLOCK, captionsWidth } = await import("../mods/side-panels/group.js");
  const cases = [
    [{ cardHidden: true }, null, MAC],
    [{ cardHidden: true, panelHidden: false, panel: "changes" }, "changes", MAC],
    [{ cardHidden: false }, "pull-requests", MAC],
    [{ cardHidden: true, panelHidden: false, panel: "browser" }, "browser", drawn("windows")],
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

test("the repair that keeps the panel when both open hides the card and its gap, and sends nothing for the panel that is already shown", () => {
  reset({ panelHidden: false, panel: "files", cardHidden: false });
  view();
  assert.deepEqual(commands, [["layout.hide", { id: "pull-requests-gap" }], ["layout.hide", { id: "pull-requests" }]]);
});

test("no press sends a command and then its opposite, or a command for a node already in the asked state", () => {
  for (const from of [null, ...GROUP]) {
    for (const id of GROUP) {
      reset({ cardHidden: true });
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
