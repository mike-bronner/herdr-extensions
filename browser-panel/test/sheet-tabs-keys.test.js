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
  "gpui-kit": `${element} export class View {} export const div = () => el('div'); export const svg = (path) => el('svg', path); export const image = (path) => el('image', path);`,
  "gpui-base": `${element} export const h_flex = () => el('h_flex'); export const v_flex = () => el('v_flex'); export const Button = { new: (id) => el('button').id(id) }; export const Scrollbar = { horizontal: (id) => el('scrollbar', id) }; export const ScrollHandle = { new: () => ({ scrolled: [], scroll_to_item(i) { this.scrolled.push(i); } }) };`,
  herdr: ["spaces", "panes", "checking", "run", "openOverlay", "theme", "window", "shared", "setShared", "layout", "settings", "layoutOptions", "nextCommand", "props"]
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
const MAIN = "../mods/sheet-tabs-browser/main.js";
const { default: Tabs, statusMark, subtitle, contrast } = await import(MAIN);
const { BINDINGS, KEY_CONTEXT, current, move } = await import("../mods/sheet-tabs-browser/focus.js");

const COLORS = ["background", "foreground", "muted", "dim", "accent", "working", "blocked", "done", "raised", "hover", "selected", "border"];
const fullTheme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i + 1).padStart(6, "0")}`]));
const STYLES = [["the sheet style", {}], ["the toolbar style", { style: "toolbar" }]];
const TOOLBAR = { style: "toolbar" };

const layoutWith = ({ ids = ["files", "changes", "browser"], hidden = true, active = "files", sidebarHidden = false } = {}) => ({
  id: "root",
  type: "row",
  children: [
    { id: "sidebar", type: "column", hidden: sidebarHidden, size: { px: 268 }, children: [] },
    { id: "work", type: "column", children: [
      { id: "tabs", type: "block", content: { mod: "sheet-tabs-browser" } },
      { id: "work-body", type: "row", children: [
        { id: "main", type: "block", content: { tab: "active" } },
        { id: "panel", type: "column", hidden, children: [
          { id: "panel-body", type: "stack", active, children: ids.map((id) => ({ id, type: "block", content: { mod: id } })) },
        ] },
      ] },
    ] },
  ],
});

const threeTabs = () => [{ id: "s1", active: true, name: "orbit-web", tabs: [
  { id: "a", active: false, named: true, name: "Saved filters", status: "working" },
  { id: "b", active: true, named: true, name: "Dev server", status: null },
  { id: "c", active: false, named: true, name: "Review", status: "blocked" },
] }];

let host, commands, overlays, commandQueue;
function reset(fields = {}) {
  stored = new Map();
  commands = [];
  overlays = [];
  commandQueue = [];
  host = {
    spaces: threeTabs,
    panes: () => [],
    checking: () => false,
    run: (name, args) => { commands.push([name, args]); },
    openOverlay: (spec) => { overlays.push(spec); },
    theme: () => fullTheme,
    window: () => ({ platform: "macos", titlebar: "native", buttons: false, maximized: false, fullscreen: false }),
    shared: () => null,
    setShared() {},
    layout: () => layoutWith(),
    settings: () => ({ zoom: 1 }),
    layoutOptions: () => ({}),
    props: () => null,
    nextCommand: () => new Promise((resolve) => { commandQueue.push(resolve); }),
    ...fields,
  };
  globalThis.host = host;
}
beforeEach(() => reset());

function makeCx({ bind } = {}) {
  const handle = { focused: false, focus() { this.focused = true; }, is_focused() { return this.focused; } };
  const cx = {
    handle,
    bound: [],
    tasks: [],
    timer: { after() {} },
    notify() {},
    stop_propagation() {},
    focus_handle: () => handle,
    bind_keys: bind ?? ((list) => { cx.bound.push(list); return list.length; }),
    spawn: (task) => { cx.tasks.push(task(cx)); },
  };
  return cx;
}

function find(node, id) {
  if (node?.ids?.includes(id)) return node;
  for (const child of node?.kids ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const all = (node) => (node && typeof node === "object" ? [node, ...(node.kids ?? []).flatMap(all)] : []);
const texts = (node) => (typeof node === "string" ? [node] : (node?.kids ?? []).flatMap(texts));
const handler = (node, name, arg) => node.calls.find(([call, first]) => call === name && (arg === undefined || first === arg)).at(arg === undefined ? 1 : 2);
const label = (node) => node.calls.find(([call]) => call === "accessibility_label")?.[1];
const labelled = (node) => all(node).filter((n) => n.calls && label(n)).map((n) => [n, label(n)]);
const CONTAINERS = ["sheet-tab-row", "toolbar-lead", "tab-capsule", "tab-scroll", "toolbar-trail", "panel-capsule", "toolbar-keys"];
const controlIds = (root) => all(root).flatMap((n) => n.ids ?? []).filter((id) => !CONTAINERS.includes(id) && !id.startsWith("tab-slot-"));
const STATUS_LABELS = ["Working", "Needs you", "Done"];

function view(props = null, cx = makeCx()) {
  host.props = () => props;
  const tabs = new Tabs();
  tabs.init(null, cx);
  return tabs;
}

function renderAt(tabs, cx, width) {
  handler(tabs.render(cx), "on_size_change")({ width }, cx);
  return tabs.render(cx);
}

function press(tabs, cx, keystroke) {
  const keys = find(tabs.render(cx), "toolbar-keys");
  const binding = BINDINGS.find((b) => b.keystroke === keystroke);
  handler(keys, "on_action", binding.action)({ action: binding.action }, cx);
}

function looks(node) {
  const skip = ["id", "accessibility_label", "tooltip", "child", "children", "on_click", "on_mouse_down", "on_mouse_up", "when", "hover"];
  return JSON.stringify(node.calls.filter(([name]) => !skip.includes(name)).map((call) => call.map((v) => (typeof v === "function" ? "fn" : v))));
}

function ringed(tabs, cx) {
  const root = tabs.render(cx);
  cx.handle.focused = false;
  const plain = tabs.render(cx);
  cx.handle.focused = true;
  return controlIds(root).filter((id) => looks(find(root, id)) !== looks(find(plain, id)));
}

function focusedView(props, fields) {
  if (fields) reset(fields);
  const cx = makeCx();
  const tabs = view(props, cx);
  cx.handle.focus();
  return { tabs, cx };
}

const ringOn = (tabs, cx) => {
  const ids = ringed(tabs, cx);
  assert.equal(ids.length, 1, JSON.stringify(ids));
  return ids[0];
};

test("each tab status gets its own shape: a spinner while working, a ! badge when it needs you, a check when done", () => {
  assert.deepEqual(statusMark("working"), { shape: "spinner", label: "Working" });
  assert.deepEqual(statusMark("blocked"), { shape: "badge", label: "Needs you" });
  assert.deepEqual(statusMark("done"), { shape: "check", label: "Done" });
  for (const status of [null, undefined, "idle", "unknown"]) assert.equal(statusMark(status), null, String(status));
});

test("the subtitle counts the tabs, then the ones that need you, then the working ones, and leaves out zero counts", () => {
  assert.equal(subtitle([]), "0 tabs");
  assert.equal(subtitle([{ status: null }]), "1 tab");
  assert.equal(subtitle([{ status: "working" }, { status: "blocked" }, { status: "working" }]), "3 tabs · 1 needs you · 2 working");
  assert.equal(subtitle([{ status: "done" }, { status: "working" }]), "2 tabs · 1 working");
  assert.equal(subtitle([{ status: "blocked" }, { status: "blocked" }, { status: "working" }]), "3 tabs · 2 need you · 1 working");
});

test("the shown panel's button says so in its spoken label in both styles, and in the toolbar style also shows an indicator beside its icon", () => {
  for (const [style, props] of STYLES) {
    reset({ layout: () => layoutWith({ hidden: false, active: "changes" }) });
    const root = view(props).render(makeCx());
    assert.deepEqual(["files", "changes", "browser"].map((id) => label(find(root, `panel-${id}`))), ["Files", "Changes, shown", "Browser"], style);
  }
  const root = view(TOOLBAR).render(makeCx());
  const kids = (id) => find(root, `panel-${id}`).kids.length;
  assert.deepEqual([kids("files"), kids("changes"), kids("browser")], [1, 2, 1]);
  reset();
  const hidden = view(TOOLBAR).render(makeCx());
  assert.deepEqual(["files", "changes", "browser"].map((id) => find(hidden, `panel-${id}`).kids.length), [1, 1, 1]);
});

const manyTabs = () => [{ id: "s1", active: true, name: "orbit-web", tabs: Array.from({ length: 8 }, (_, i) => (
  { id: `t${i}`, active: i === 5, named: true, name: `Tab ${i}`, status: null }
)) }];

test("in the toolbar style, the tabs scroll as the row narrows: the title goes first, then the panel buttons, and the keyboard reaches only what shows", () => {
  const { tabs, cx } = focusedView(TOOLBAR, { spaces: manyTabs });
  const steps = [[600, true, ["panel-files", "panel-changes", "panel-browser"]], [400, false, ["panel-files", "panel-changes", "panel-browser"]], [250, false, []]];
  for (const [width, title, panelIds] of steps) {
    const root = renderAt(tabs, cx, width);
    assert.equal(Boolean(find(root, "toolbar-title")), title, `${width}`);
    assert.equal(texts(root).includes("orbit-web"), title, `${width}`);
    assert.deepEqual(controlIds(root).filter((id) => id.startsWith("panel-")), panelIds, `${width}`);
    assert.deepEqual(tabs.controls.filter((c) => c.group !== "tabs").map((c) => c.id), panelIds, `${width}`);
    assert.ok(find(root, "tab-new") && find(root, "close-t5"), `${width}`);
  }
  press(tabs, cx, "tab");
  assert.equal(ringOn(tabs, cx), "tab-t5");
});

test("in the toolbar style, the tab strip has a scrollbar and brings the active tab back into view when its size changes", () => {
  host.spaces = manyTabs;
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  const root = tabs.render(cx);
  assert.ok(all(root).some((n) => n.kind === "scrollbar" && n.arg === "tab-scroll"));
  tabs.scroll.scrolled = [];
  handler(find(root, "tab-scroll"), "on_size_change")({ width: 300 }, cx);
  assert.deepEqual(tabs.scroll.scrolled, [5]);
});

test("in the toolbar style, a tab at or before the active one that changes size scrolls the active tab back into view, and a later tab does not", () => {
  host.spaces = manyTabs;
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  const root = tabs.render(cx);
  for (const id of ["tab-t2", "tab-t5"]) {
    tabs.scroll.scrolled = [];
    handler(find(root, id), "on_size_change")({ width: 120 }, cx);
    assert.deepEqual(tabs.scroll.scrolled, [5], id);
  }
  assert.ok(!find(root, "tab-t6").calls.some(([call]) => call === "on_size_change"));
});

const toolbarBlock = (layout) => {
  layout.children[1].children[0].content.props = TOOLBAR;
  return layout;
};

function measured(tabs, cx, sizes) {
  const root = renderAt(tabs, cx, sizes.row);
  for (const [id, width] of [["toolbar-lead", sizes.lead], ["toolbar-trail", sizes.trail], ["tab-capsule", sizes.capsule]]) {
    handler(find(root, id), "on_size_change")({ width }, cx);
  }
  return tabs.render(cx);
}

const margins = (node) => node.calls.filter(([call]) => call === "ml" || call === "mr");

test("in the toolbar style, the tab capsule moves to the window's center once the row, the title, the buttons and the capsule are measured", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  assert.deepEqual(margins(find(tabs.render(cx), "tab-capsule")), []);
  const root = measured(tabs, cx, { row: 1400, lead: 220, trail: 122, capsule: 300 });
  assert.deepEqual(margins(find(root, "tab-capsule")), [["mr", 365]]);
});

test("in the toolbar style, the capsule's move reads measured sizes at the window's zoom", () => {
  host.layout = () => toolbarBlock(layoutWith());
  host.settings = () => ({ zoom: 2 });
  const cx = makeCx();
  const root = measured(view(TOOLBAR, cx), cx, { row: 2800, lead: 440, trail: 244, capsule: 600 });
  assert.deepEqual(margins(find(root, "tab-capsule")), [["mr", 365]]);
});

test("in the toolbar style, a narrow row keeps the capsule beside the title instead of over it", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const cx = makeCx();
  const root = measured(view(TOOLBAR, cx), cx, { row: 1000, lead: 220, trail: 122, capsule: 300 });
  assert.ok(find(root, "toolbar-title"));
  assert.deepEqual(margins(find(root, "tab-capsule")), [["mr", 287]]);
});

test("in the toolbar style, the capsule stays centered between its neighbours when the layout does not place the toolbar block", () => {
  const cx = makeCx();
  const root = measured(view(TOOLBAR, cx), cx, { row: 1400, lead: 220, trail: 122, capsule: 300 });
  assert.deepEqual(margins(find(root, "tab-capsule")), []);
});

test("in the toolbar style, a fixed block right of the toolbar's column moves the capsule right until it stops beside the buttons", () => {
  host.layout = () => {
    const layout = toolbarBlock(layoutWith());
    layout.children.push({ id: "dock", type: "block", size: { px: 1200 }, content: { mod: "dock" } });
    return layout;
  };
  const cx = makeCx();
  const root = measured(view(TOOLBAR, cx), cx, { row: 1400, lead: 220, trail: 122, capsule: 300 });
  assert.deepEqual(margins(find(root, "tab-capsule")), [["ml", 687]]);
});

test("in the toolbar style, with the sidebar hidden, the capsule centers on a window that starts at the row's left edge", () => {
  host.layout = () => toolbarBlock(layoutWith({ sidebarHidden: true }));
  const cx = makeCx();
  const root = measured(view(TOOLBAR, cx), cx, { row: 1400, lead: 264, trail: 122, capsule: 300 });
  assert.ok(find(find(root, "toolbar-lead"), "restore-sidebar"));
  assert.deepEqual(margins(find(root, "tab-capsule")), [["mr", 141]]);
});

test("in the toolbar style, a row too narrow for the title draws no lead group and ignores its earlier width", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  measured(tabs, cx, { row: 1400, lead: 220, trail: 122, capsule: 300 });
  const narrow = renderAt(tabs, cx, 500);
  assert.equal(find(narrow, "toolbar-lead"), null);
  handler(find(narrow, "toolbar-trail"), "on_size_change")({ width: 122 }, cx);
  handler(find(narrow, "tab-capsule"), "on_size_change")({ width: 200 }, cx);
  assert.deepEqual(margins(find(tabs.render(cx), "tab-capsule")), [["mr", 119]]);
});

test("in the toolbar style, a size report asks for a redraw only when the width changes", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const cx = makeCx();
  let notified = 0;
  cx.notify = () => { notified++; };
  const root = view(TOOLBAR, cx).render(cx);
  for (const id of ["tab-capsule", "toolbar-lead", "toolbar-trail"]) {
    notified = 0;
    handler(find(root, id), "on_size_change")({ width: 240 }, cx);
    handler(find(root, id), "on_size_change")({ width: 240 }, cx);
    assert.equal(notified, 1, id);
    handler(find(root, id), "on_size_change")({ width: 250 }, cx);
    assert.equal(notified, 2, id);
  }
});

const fourStatuses = () => [{ id: "s1", active: true, tabs: [
  { id: "w", active: true, named: true, name: "w", status: "working" },
  { id: "n", active: false, named: true, name: "n", status: "blocked" },
  { id: "d", active: false, named: true, name: "d", status: "done" },
  { id: "i", active: false, named: true, name: "i", status: "idle" },
] }];

test("in the toolbar style, a tab carries its status shape with a spoken label, and an idle tab carries none", () => {
  host.spaces = fourStatuses;
  const root = view(TOOLBAR).render(makeCx());
  const marks = (id) => labelled(find(root, `tab-${id}`)).filter(([, l]) => STATUS_LABELS.includes(l));
  const [[spinner]] = marks("w");
  assert.equal(spinner.kind, "svg");
  assert.match(spinner.arg, /spinner\.svg$/);
  assert.ok(spinner.calls.some(([call]) => call === "spin"));
  const [[badge]] = marks("n");
  assert.deepEqual(texts(badge), ["!"]);
  const [[check]] = marks("d");
  assert.match(check.arg, /circle-check\.svg$/);
  assert.deepEqual(marks("i"), []);
});

test("without the style prop, or with any other value, the tab row keeps today's marks: a spinner while working and no ! badge or check", () => {
  for (const props of [{}, undefined, null, { style: "sheet" }, { style: "Toolbar" }, { style: true }]) {
    reset({ spaces: fourStatuses });
    const root = view(props).render(makeCx());
    const name = JSON.stringify(props);
    assert.deepEqual(labelled(root).filter(([, l]) => STATUS_LABELS.includes(l)), [], name);
    assert.ok(!texts(root).includes("!"), name);
    assert.ok(!all(root).some((n) => /circle-check\.svg$/.test(n.arg ?? "")), name);
    assert.ok(all(find(root, "tab-w")).some((n) => /spinner\.svg$/.test(n.arg ?? "")), name);
    assert.equal(find(root, "tab-capsule"), null, name);
  }
});

test("the toolbar style shows the space name and its status subtitle at the leading edge, and the sheet style shows neither", () => {
  const toolbar = texts(view(TOOLBAR).render(makeCx()));
  assert.ok(toolbar.includes("orbit-web"));
  assert.ok(toolbar.includes("3 tabs · 1 needs you · 1 working"));
  const sheet = texts(view().render(makeCx()));
  assert.ok(!sheet.includes("orbit-web"));
  assert.ok(!sheet.some((s) => s.includes(" tabs")));
});

test("the style comes from the block's props(), as Herdr delivers it, and never from init's argument", () => {
  const styleOf = (fromProps, fromInit) => {
    host.props = () => fromProps;
    const tabs = new Tabs();
    tabs.init(fromInit, makeCx());
    return find(tabs.render(makeCx()), "tab-capsule") ? "toolbar" : "sheet";
  };
  assert.equal(styleOf(TOOLBAR, null), "toolbar");
  assert.equal(styleOf(null, TOOLBAR), "sheet");
  assert.equal(styleOf({}, TOOLBAR), "sheet");
});

const longActive = (icon) => ({
  spaces: () => [{ id: "s1", active: true, name: "orbit-web", tabs: [
    { id: "a", active: false, named: true, name: "Saved filters", status: null },
    { id: "r", active: true, named: true, name: "Review passkeys PR, with a name long enough to truncate", status: null },
  ] }],
  panes: () => [{ pane: "p1", tab: "r", program: { name: "claude", key: "claude", agent: true, ...icon } }],
});
const pathTo = (node, arg) => node?.arg === arg ? [node] : (node?.kids ?? []).flatMap((kid) => {
  const below = pathTo(kid, arg);
  return below.length ? [node, ...below] : [];
});

for (const [style, props] of STYLES) {
  for (const [kind, icon] of [["a tinted svg", { icon: "icons/claude.svg", tint: true }], ["an image", { icon: "icons/claude.png" }]]) {
    test(`in ${style}, an active tab whose name truncates in a narrow row keeps its program icon, drawn as ${kind}, from shrinking`, () => {
      for (const width of [640, 560, 480]) {
        reset(longActive(icon));
        const cx = makeCx();
        const trail = pathTo(find(renderAt(view(props, cx), cx, width), "tab-r"), icon.icon);
        assert.ok(trail.length > 1, `${width}: icon drawn`);
        assert.ok(trail.slice(1).some((n) => n.calls.some(([call]) => call === "flex_none")), `${width}: icon does not shrink`);
      }
    });
  }
}

test("a zoomed tab says so in the toolbar style", () => {
  host.spaces = () => [{ id: "s1", active: true, tabs: [{ id: "z", active: true, named: true, name: "z", status: null, zoomed: true }] }];
  assert.ok(labelled(find(view(TOOLBAR).render(makeCx()), "tab-z")).some(([, l]) => l === "Zoomed"));
});

test("the toolbar style shows Files, Changes and Browser as labelled icon buttons, in that order, when panel-body holds all three", () => {
  const root = view(TOOLBAR).render(makeCx());
  const ids = controlIds(root).filter((id) => id.startsWith("panel-"));
  assert.deepEqual(ids, ["panel-files", "panel-changes", "panel-browser"]);
  assert.deepEqual(ids.map((id) => label(find(root, id))), ["Files", "Changes", "Browser"]);
  for (const id of ids) assert.equal(find(root, id).calls.find(([call]) => call === "tooltip")[1], label(find(root, id)));
});

test("in the toolbar style, Browser shows only with a browser block, and a panel the workspace did not pick shows no button", () => {
  host.layout = () => layoutWith({ ids: ["files", "changes"] });
  assert.deepEqual(controlIds(view(TOOLBAR).render(makeCx())).filter((id) => id.startsWith("panel-")), ["panel-files", "panel-changes"]);
  reset({ shared: (key) => (key === "workspace.panels" ? ["changes"] : null) });
  assert.deepEqual(controlIds(view(TOOLBAR).render(makeCx())).filter((id) => id.startsWith("panel-")), ["panel-changes", "panel-browser"]);
});

test("in the toolbar style, a panel button shows its panel, switches from another, and hides its own", () => {
  const cases = [
    [{ hidden: true }, [["layout.select", { stack: "panel-body", child: "browser" }], ["layout.show", { id: "panel" }]]],
    [{ hidden: false, active: "changes" }, [["layout.select", { stack: "panel-body", child: "browser" }], ["layout.show", { id: "panel" }]]],
    [{ hidden: false, active: "browser" }, [["layout.hide", { id: "panel" }]]],
  ];
  for (const [shape, want] of cases) {
    reset({ layout: () => layoutWith(shape) });
    const cx = makeCx();
    const root = view(TOOLBAR, cx).render(cx);
    commands = [];
    handler(find(root, "panel-browser"), "on_click")({}, cx);
    assert.deepEqual(commands, want, JSON.stringify(shape));
  }
});

test("in the toolbar style, switching to a space that last showed the browser shows it again", () => {
  let now = "s1";
  host.spaces = () => ["s1", "s2"].map((id) => ({ id, active: id === now, tabs: [] }));
  stored.set("panels", JSON.stringify({ s2: "browser" }));
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  tabs.render(cx);
  commands = [];
  now = "s2";
  tabs.render(cx);
  assert.deepEqual(commands, [["layout.select", { stack: "panel-body", child: "browser" }], ["layout.show", { id: "panel" }]]);
});

for (const [style, props] of STYLES) {
  test(`in ${style}, pressing a tab selects it, dragging one onto another moves it, a double press renames and a right press opens the tab menu`, () => {
    const cx = makeCx();
    const root = view(props, cx).render(cx);
    handler(find(root, "tab-a"), "on_mouse_down", "left")({ click_count: 1 }, cx);
    handler(find(root, "tab-a"), "on_mouse_up", "left")({}, cx);
    assert.deepEqual(commands, [["tab.select", { id: "a" }]]);
    commands = [];
    handler(find(root, "tab-a"), "on_mouse_down", "left")({ click_count: 1 }, cx);
    handler(find(root, "tab-c"), "on_mouse_up", "left")({}, cx);
    assert.deepEqual(commands, [["tab.move", { id: "a", index: 3 }]]);
    commands = [];
    handler(find(root, "tab-b"), "on_mouse_down", "left")({ click_count: 2 }, cx);
    assert.deepEqual(commands, [["tab.rename", { id: "b" }]]);
    handler(find(root, "tab-c"), "on_mouse_down", "right")({}, cx);
    assert.deepEqual(overlays, [{ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: "c", space: "s1" } } }]);
  });

  test(`in ${style}, only the active tab has a close button, and it closes that tab`, () => {
    const cx = makeCx();
    const root = view(props, cx).render(cx);
    assert.equal(find(root, "close-a"), null);
    assert.equal(find(root, "close-c"), null);
    handler(find(root, "close-b"), "on_click")({}, cx);
    assert.deepEqual(commands, [["tab.close", { id: "b" }]]);
  });

  test(`in ${style}, the new tab button opens the new menu`, () => {
    const cx = makeCx();
    handler(find(view(props, cx).render(cx), "tab-new"), "on_click")({}, cx);
    assert.deepEqual(overlays, [{ mod: "new-menu", kind: "popup", width: 250, height: 512 }]);
  });

  test(`in ${style}, a hidden sidebar shows a Show sidebar button that brings it back`, () => {
    const cx = makeCx();
    assert.equal(find(view(props, cx).render(cx), "restore-sidebar"), null);
    host.layout = () => layoutWith({ sidebarHidden: true });
    const root = view(props, cx).render(cx);
    assert.equal(label(find(root, "restore-sidebar")), "Show sidebar");
    commands = [];
    handler(find(root, "restore-sidebar"), "on_click")({}, cx);
    assert.deepEqual(commands, [["layout.resize", { id: "sidebar", px: 268 }], ["layout.show", { id: "sidebar" }], ["layout.hide", { id: "sheet-left-margin" }]]);
  });

  test(`in ${style}, window controls show only when the window asks for them, and each runs its window command`, () => {
    assert.equal(find(view(props).render(makeCx()), "minimize"), null);
    for (const maximized of [false, true]) {
      reset({ window: () => ({ platform: "windows", titlebar: "none", buttons: true, maximized, fullscreen: false }) });
      const cx = makeCx();
      const root = view(props, cx).render(cx);
      assert.equal(label(find(root, "maximize")), maximized ? "Restore" : "Maximize");
      for (const [id, command] of [["minimize", "window.minimize"], ["maximize", "window.maximize"], ["close-window", "window.close"]]) {
        commands = [];
        handler(find(root, id), "on_click")({}, cx);
        assert.deepEqual(commands, [[command, undefined]], id);
      }
    }
  });

  test(`in ${style}, the focus command puts the keyboard on the tab row, and only then does a control show the focus ring`, async () => {
    const cx = makeCx();
    const tabs = view(props, cx);
    const before = tabs.render(cx);
    commandQueue.shift()("ignored");
    await new Promise(setImmediate);
    assert.equal(cx.handle.is_focused(), false);
    const still = tabs.render(cx);
    assert.deepEqual(controlIds(still).filter((id) => looks(find(still, id)) !== looks(find(before, id))), []);
    commandQueue.shift()("focus");
    await new Promise(setImmediate);
    assert.equal(cx.handle.is_focused(), true);
    const after = tabs.render(cx);
    assert.deepEqual(controlIds(after).filter((id) => looks(find(after, id)) !== looks(find(before, id))), ["tab-b"]);
  });

  test(`in ${style}, the keys element tracks the focus handle under the mod's key context`, () => {
    const cx = makeCx();
    const keys = find(view(props, cx).render(cx), "toolbar-keys");
    assert.deepEqual(keys.calls.find(([call]) => call === "key_context"), ["key_context", "SheetTabsBrowser"]);
    assert.equal(keys.calls.find(([call]) => call === "track_focus")[1], cx.handle);
    assert.deepEqual(keys.calls.filter(([call]) => call === "on_action").map(([, action]) => action).sort(),
      [...new Set(BINDINGS.map((b) => b.action))].sort());
  });

  test(`in ${style}, the focus ring starts on the active tab, and the arrows walk the tab group without leaving it`, () => {
    const { tabs, cx } = focusedView(props);
    assert.equal(ringOn(tabs, cx), "tab-b");
    const walk = [["right", "close-b"], ["right", "tab-c"], ["right", "tab-new"], ["right", "tab-new"], ["left", "tab-c"], ["left", "close-b"], ["left", "tab-b"], ["left", "tab-a"], ["left", "tab-a"]];
    for (const [key, want] of walk) {
      press(tabs, cx, key);
      assert.equal(ringOn(tabs, cx), want, key);
    }
  });

  test(`in ${style}, Tab and Shift-Tab move between the groups in reading order and wrap at the ends`, () => {
    const { tabs, cx } = focusedView(props, {
      layout: () => layoutWith({ sidebarHidden: true }),
      window: () => ({ platform: "windows", titlebar: "none", buttons: true, maximized: false, fullscreen: false }),
    });
    const walk = [["tab", "panel-files"], ["tab", "minimize"], ["tab", "restore-sidebar"], ["tab", "tab-b"], ["shift-tab", "restore-sidebar"], ["shift-tab", "minimize"], ["shift-tab", "panel-files"]];
    for (const [key, want] of walk) {
      press(tabs, cx, key);
      assert.equal(ringOn(tabs, cx), want, key);
    }
  });

  test(`in ${style}, Enter and Space activate the focused control exactly as a click does`, () => {
    const { tabs, cx } = focusedView(props);
    press(tabs, cx, "left");
    press(tabs, cx, "enter");
    assert.deepEqual(commands, [["tab.select", { id: "a" }]]);
    commands = [];
    press(tabs, cx, "right");
    press(tabs, cx, "right");
    press(tabs, cx, "space");
    assert.deepEqual(commands, [["tab.close", { id: "b" }]]);
    commands = [];
    press(tabs, cx, "right");
    press(tabs, cx, "right");
    press(tabs, cx, "enter");
    assert.deepEqual(overlays, [{ mod: "new-menu", kind: "popup", width: 250, height: 512 }]);
    press(tabs, cx, "tab");
    press(tabs, cx, "right");
    press(tabs, cx, "right");
    press(tabs, cx, "enter");
    assert.deepEqual(commands, [["layout.select", { stack: "panel-body", child: "browser" }], ["layout.show", { id: "panel" }]]);
  });

  test(`in ${style}, moving the ring onto a tab or its close button scrolls that tab into view, and moving it elsewhere scrolls nothing`, () => {
    const { tabs, cx } = focusedView(props);
    tabs.render(cx);
    tabs.scroll.scrolled = [];
    press(tabs, cx, "left");
    press(tabs, cx, "right");
    press(tabs, cx, "right");
    press(tabs, cx, "right");
    assert.deepEqual(tabs.scroll.scrolled, [0, 1, 1, 2]);
    tabs.scroll.scrolled = [];
    press(tabs, cx, "right");
    press(tabs, cx, "tab");
    assert.deepEqual(tabs.scroll.scrolled, []);
  });

  test(`in ${style}, Escape hands the keyboard back to the pane below`, () => {
    const { tabs, cx } = focusedView(props);
    press(tabs, cx, "escape");
    assert.deepEqual(commands, [["pane.go", { direction: "down" }]]);
  });

  test(`in ${style}, when the focused tab closes, the ring moves to the control that took its place`, () => {
    const { tabs, cx } = focusedView(props);
    press(tabs, cx, "right");
    press(tabs, cx, "right");
    assert.equal(ringOn(tabs, cx), "tab-c");
    host.spaces = () => [{ id: "s1", active: true, tabs: [{ id: "a", active: false, named: true, name: "a" }, { id: "b", active: true, named: true, name: "b" }] }];
    assert.equal(ringOn(tabs, cx), "tab-new");
  });

  test(`in ${style}, with the keys bound, the key handler leaves every key to the bound actions, so one press moves once`, () => {
    const { tabs, cx } = focusedView(props);
    const keys = find(tabs.render(cx), "toolbar-keys");
    handler(keys, "on_key_down")({ keystroke: "right", key: "right" }, cx);
    handler(keys, "on_key_down")({ keystroke: "enter", key: "enter" }, cx);
    assert.equal(ringOn(tabs, cx), "tab-b");
    assert.deepEqual(commands, []);
  });
}

test("contrast gives the WCAG ratio of two colours, in either order", () => {
  assert.equal(contrast("#000000", "#ffffff"), 21);
  assert.equal(contrast("#ffffff", "#000000"), 21);
  assert.equal(contrast("#777777", "#777777"), 1);
  assert.ok(Math.abs(contrast("#767676", "#ffffff") - 4.54) < 0.01);
});

const hex = (n) => n.toString(16).padStart(2, "0");
const GROUNDS = [
  ...Array.from({ length: 18 }, (_, i) => `#${hex(i * 15).repeat(3)}`),
  "#ff0000", "#00ff00", "#0000ff", "#ffff00", "#00ffff", "#ff00ff",
  "#3366cc", "#e0a030", "#1e1e2e", "#fdf6e3", "#0052ac", "#8dc4ff", "#000080",
];
const ACCENTS = ["#0052ac", "#8dc4ff", "#000080", "#777777"];
const ringColor = (node) => node.calls.filter(([call]) => call === "border_color").at(-1)?.[1];

test("in the sheet style, the ring on the active tab and its close button reaches 3:1 against the program's background, light or dark", () => {
  assert.ok(ACCENTS.every((accent) => GROUNDS.some((ground) => contrast(accent, ground) < 3)));
  for (const accent of ACCENTS) {
    for (const ground of GROUNDS) {
      const { tabs, cx } = focusedView({}, { theme: () => ({ ...fullTheme, accent }), panes: () => [{ id: "p1", tab: "b", program_background: ground }] });
      for (const id of ["tab-b", "close-b"]) {
        if (id === "close-b") press(tabs, cx, "right");
        assert.equal(ringOn(tabs, cx), id);
        const color = ringColor(find(tabs.render(cx), id));
        assert.ok(contrast(color, ground) >= 3, JSON.stringify({ accent, ground, id, color }));
      }
    }
  }
});

test("in the sheet style, the ring on the active tab reaches 3:1 against the theme background when no program colours the sheet", () => {
  for (const [accent, background] of [["#000005", "#000001"], ["#f0f0f0", "#ffffff"], ["#0052ac", "#1e1e2e"]]) {
    const { tabs, cx } = focusedView({}, { theme: () => ({ ...fullTheme, accent, background }) });
    const color = ringColor(find(tabs.render(cx), "tab-b"));
    assert.ok(contrast(color, background) >= 3, JSON.stringify({ accent, background, color }));
  }
});

test("in the sheet style, a tab row without the keyboard draws no ring, even on a program's background", () => {
  reset({ panes: () => [{ id: "p1", tab: "b", program_background: "#101010" }] });
  const cx = makeCx();
  const root = view({}, cx).render(cx);
  assert.deepEqual(all(root).filter((n) => n.calls?.some(([call]) => call === "border_color")).flatMap((n) => n.ids), []);
});

test("in the sheet style, a row too narrow for the close button and the panel buttons leaves them out of keyboard reach", () => {
  const { tabs, cx } = focusedView({});
  const root = renderAt(tabs, cx, 150);
  assert.equal(find(root, "close-b"), null);
  assert.deepEqual(controlIds(root).filter((id) => id.startsWith("panel-")), []);
  assert.deepEqual(tabs.controls.map((c) => c.id), ["tab-a", "tab-b", "tab-c", "tab-new"]);
  press(tabs, cx, "right");
  assert.equal(ringOn(tabs, cx), "tab-c");
  press(tabs, cx, "tab");
  assert.equal(ringOn(tabs, cx), "tab-b");
});

test("the tab row binds its keys as exact keystroke, action and context triples under its own context", () => {
  assert.equal(KEY_CONTEXT, "SheetTabsBrowser");
  assert.deepEqual(BINDINGS, [
    { keystroke: "tab", action: "sheet_tabs_browser_next_group", context: "SheetTabsBrowser" },
    { keystroke: "shift-tab", action: "sheet_tabs_browser_prev_group", context: "SheetTabsBrowser" },
    { keystroke: "right", action: "sheet_tabs_browser_next", context: "SheetTabsBrowser" },
    { keystroke: "left", action: "sheet_tabs_browser_prev", context: "SheetTabsBrowser" },
    { keystroke: "enter", action: "sheet_tabs_browser_activate", context: "SheetTabsBrowser" },
    { keystroke: "space", action: "sheet_tabs_browser_activate", context: "SheetTabsBrowser" },
    { keystroke: "escape", action: "sheet_tabs_browser_leave", context: "SheetTabsBrowser" },
  ]);
});

test("a fresh copy binds the keys on its first init and not again on a second", async () => {
  const { default: Fresh } = await import(`${MAIN}?bind-once`);
  const cx = makeCx();
  new Fresh().init(null, cx);
  host.props = () => TOOLBAR;
  new Fresh().init(null, cx);
  assert.deepEqual(cx.bound, [BINDINGS]);
});

test("a check run binds no keys and waits for no commands", async () => {
  const { default: Fresh } = await import(`${MAIN}?checking`);
  host.checking = () => true;
  const cx = makeCx();
  new Fresh().init(null, cx);
  assert.deepEqual(cx.bound, []);
  assert.deepEqual(cx.tasks, []);
});

test("when binding the keys fails, the key handler still moves the ring and activates controls", async () => {
  const { default: Fresh } = await import(`${MAIN}?bind-fails`);
  const cx = makeCx({ bind: () => { throw new Error("no keymap"); } });
  const tabs = new Fresh();
  tabs.init(null, cx);
  cx.handle.focus();
  const keyDown = (keystroke) => handler(find(tabs.render(cx), "toolbar-keys"), "on_key_down")({ keystroke, key: keystroke }, cx);
  keyDown("left");
  keyDown("enter");
  assert.deepEqual(commands, [["tab.select", { id: "a" }]]);
  commands = [];
  keyDown("x");
  keyDown("escape");
  assert.deepEqual(commands, [["pane.go", { direction: "down" }]]);
});

test("current keeps a known control, falls back to the same position, then to the entry control, then to the first", () => {
  const controls = [{ id: "x", group: 1 }, { id: "y", group: 1, entry: true }, { id: "z", group: 2 }];
  assert.equal(current(controls, "z", 0), "z");
  assert.equal(current(controls, "gone", 1), "y");
  assert.equal(current(controls, "gone", 9), "z");
  assert.equal(current(controls, "gone", null), "y");
  assert.equal(current(controls.map(({ entry, ...c }) => c), null, null), "x");
  assert.equal(current([], "x", 0), null);
});

test("move steps inside a group with the arrows and jumps to a group's entry control with Tab", () => {
  const controls = [{ id: "s", group: "side" }, { id: "t1", group: "tabs" }, { id: "t2", group: "tabs", entry: true }, { id: "p", group: "panels" }];
  assert.equal(move(controls, "t1", "next"), "t2");
  assert.equal(move(controls, "t2", "next"), "t2");
  assert.equal(move(controls, "t1", "prev"), "t1");
  assert.equal(move(controls, "s", "next-group"), "t2");
  assert.equal(move(controls, "p", "next-group"), "s");
  assert.equal(move(controls, "s", "prev-group"), "p");
  assert.equal(move(controls, "gone", "next"), "t2");
});
