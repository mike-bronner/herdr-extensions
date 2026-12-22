import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const element = `const el = (kind, arg) => {
  const node = { kind, arg, kids: [], ids: [], calls: [], styles: {} };
  const e = new Proxy(node, { get(t, name) {
    if (name in t) return t[name];
    if (name === "then") return undefined;
    return (...a) => {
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
  "gpui-kit": `${element} export class View {} export const div = () => el('div'); export const svg = (path) => el('svg', path); export const image = (path) => el('image', path);`,
  "gpui-base": `${element} export const h_flex = () => el('h_flex'); export const v_flex = () => el('v_flex'); export const Button = { new: (id) => el('button').id(id) }; export const Scrollbar = { horizontal: (id) => el('scrollbar', id) }; export const ScrollHandle = { new: () => ({ scrolled: [], scroll_to_item(i) { this.scrolled.push(i); }, content: { width: 0, height: 0 }, content_size() { return this.content; } }) };`,
  herdr: ["spaces", "panes", "checking", "run", "openOverlay", "theme", "window", "shared", "setShared", "layout", "settings", "layoutOptions", "nextCommand", "props", "readTextFile", "appHome"]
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
const { BINDINGS, KEY_CONTEXT, current, edge, move } = await import("../mods/sheet-tabs-browser/focus.js");
const { GAP, capsuleRoom } = await import("../mods/sheet-tabs-browser/center.js");

const COLORS = ["background", "foreground", "muted", "dim", "accent", "working", "blocked", "done", "raised", "hover", "selected", "border"];
const fullTheme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i + 1).padStart(6, "0")}`]));
const STYLES = [["the sheet style", {}], ["the toolbar style", { style: "toolbar" }]];
const TOOLBAR = { style: "toolbar" };

const layoutWith = ({ ids = ["files", "changes", "browser"], hidden = true, active = "files", sidebarHidden = false, sidePanels = false } = {}) => ({
  id: "root",
  type: "row",
  children: [
    { id: "sidebar", type: "column", hidden: sidebarHidden, size: { px: 268 }, children: [] },
    { id: "work", type: "column", children: [
      { id: "tabs", type: "block", content: { mod: "sheet-tabs-browser" } },
      ...(sidePanels ? [{ id: "side-panels", type: "block", size: { px: 162 }, content: { mod: "side-panels" } }] : []),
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
    readTextFile: async () => null,
    appHome: () => "/app",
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

const face = (node) => node.kids[0];
const all = (node) => (node && typeof node === "object" ? [node, ...(node.kids ?? []).flatMap(all)] : []);
const texts = (node) => (typeof node === "string" ? [node] : (node?.kids ?? []).flatMap(texts));
const handler = (node, name, arg) => node.calls.find(([call, first]) => call === name && (arg === undefined || first === arg)).at(arg === undefined ? 1 : 2);
const label = (node) => node.calls.find(([call]) => call === "accessibility_label")?.[1];
const labelled = (node) => all(node).filter((n) => n.calls && label(n)).map((n) => [n, label(n)]);
const CONTAINERS = ["sheet-tab-row", "toolbar-lead", "toolbar-title", "tab-capsule", "tab-scroll", "toolbar-trail", "panel-capsule", "toolbar-keys"];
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
  const row = find(tabs.render(cx), "sheet-tab-row");
  const binding = BINDINGS.find((b) => b.keystroke === keystroke);
  handler(row, "on_action", binding.action)({ action: binding.action }, cx);
}

const holds = (node) => node?.calls.find(([call]) => call === "track_focus")?.[1];
const holders = (root) => all(root).filter((n) => n.calls && holds(n)).flatMap((n) => n.ids);
const painted = (node) => [...node.calls, ...(holds(node)?.is_focused() ? node.styles.focus?.calls ?? [] : [])];
const lastArg = (calls, name) => calls.filter(([call]) => call === name).at(-1)?.[1];
const ringColor = (node) => lastArg(painted(node), "border_color");
const visible = (color) => color !== undefined && !/^#[0-9a-f]{6}00$/i.test(color);
const rings = (root) => controlIds(root).filter((id) => visible(ringColor(find(root, id))));

function looks(node) {
  const skip = ["id", "accessibility_label", "tooltip", "child", "children", "on_click", "on_mouse_down", "on_mouse_up", "when", "hover", "focus", "track_focus"];
  return JSON.stringify(painted(node).filter(([name]) => !skip.includes(name)).map((call) => call.map((v) => (typeof v === "function" ? "fn" : v))));
}

function ringed(tabs, cx) {
  const root = tabs.render(cx);
  cx.handle.focused = false;
  const plain = tabs.render(cx);
  cx.handle.focused = true;
  const changed = controlIds(root).filter((id) => looks(find(root, id)) !== looks(find(plain, id)));
  assert.deepEqual(rings(root), changed);
  return changed;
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
  const kids = (id) => face(find(root, `panel-${id}`)).kids.length;
  assert.deepEqual([kids("files"), kids("changes"), kids("browser")], [1, 2, 1]);
  reset();
  const hidden = view(TOOLBAR).render(makeCx());
  assert.deepEqual(["files", "changes", "browser"].map((id) => face(find(hidden, `panel-${id}`)).kids.length), [1, 1, 1]);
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

for (const platform of ["windows", "linux"]) test(`in the toolbar style on ${platform}, the ring is a halo outside the ringed control: its band sits in a margin of the same width pulled back, so no face moves or resizes, and the active tab's cap grows by the band`, () => {
  const { tabs, cx } = focusedView(TOOLBAR, {
    layout: () => toolbarBlock(layoutWith({ sidebarHidden: true })),
    window: () => ({ platform, titlebar: "none", buttons: true, maximized: false, fullscreen: false }),
  });
  renderAt(tabs, cx, 1400);
  const faces = (root) => controlIds(root).map((id) => JSON.stringify(face(find(root, id)).calls.map((call) => call[0] === "child" ? ["child"] : call)));
  const seen = new Set();
  for (const keys of [[], ["right"], ["right", "right"], ["right", "right", "right"], ["tab"], ["tab", "tab"], ["shift-tab"]]) {
    tabs.at = null;
    tabs.atIndex = null;
    cx.handle.focus();
    for (const key of keys) press(tabs, cx, key);
    const id = ringOn(tabs, cx);
    seen.add(id);
    const root = tabs.render(cx);
    cx.handle.focused = false;
    const plain = tabs.render(cx);
    cx.handle.focused = true;
    const ringed = find(root, id);
    const band = callArg(ringed, "border");
    assert.ok(band > 0, id);
    assert.equal(callArg(ringed, "m"), -band, id);
    assert.equal(holds(ringed), cx.handle, id);
    assert.deepEqual(faces(root), faces(plain), id);
    if (id === "tab-b") assert.equal(maxWidth(ringed) - maxWidth(find(plain, id)), 2 * band);
  }
  assert.ok(["tab-b", "close-b", "tab-new", "panel-files", "minimize", "restore-sidebar"].every((id) => seen.has(id)), JSON.stringify([...seen]));
});

test("in the toolbar style, a halo on any tab is not clipped by the strip: the strip pads each end and its top and bottom by the band, and its holder pulls back by as much, within the capsule's end padding", () => {
  const { tabs, cx } = focusedView(TOOLBAR);
  const root = tabs.render(cx);
  const ringed = find(root, "tab-b");
  const band = callArg(ringed, "border");
  const strip = find(root, "tab-scroll"), capsule = find(root, "tab-capsule");
  const holder = capsule.kids.find((kid) => kid.kids.includes(strip));
  assert.ok(band > 0);
  assert.equal(callArg(strip, "px"), band);
  assert.equal(callArg(holder, "mx"), -band);
  assert.equal(callArg(strip, "py"), band);
  assert.equal(callArg(holder, "my"), -band);
  assert.ok(callArg(capsule, "px") >= band);
});

test("in the toolbar style, the tab scrollbar keeps its place along the capsule's bottom edge now that the strip's holder reaches the band past the faces", () => {
  host.spaces = manyTabs;
  const cx = makeCx();
  const root = view(TOOLBAR, cx).render(cx);
  const strip = find(root, "tab-scroll"), capsule = find(root, "tab-capsule");
  const holder = capsule.kids.find((kid) => kid.kids.includes(strip));
  const bar = holder.kids.find((kid) => kid.kind === "scrollbar");
  assert.equal(callArg(bar, "bottom"), 0);
  assert.equal(callArg(bar, "left"), callArg(strip, "px"));
  assert.equal(callArg(bar, "right"), callArg(strip, "px"));
});

const parentOf = (node, target) => node?.kids?.includes(target) ? node : (node?.kids ?? []).reduce((found, kid) => found ?? parentOf(kid, target), null);

test("in the toolbar style, a ringed control beside a filled one keeps its whole band: every row that holds it spaces the faces at least the band apart, the strip's end into New tab included", () => {
  const { tabs, cx } = focusedView(TOOLBAR, { layout: () => toolbarBlock(layoutWith({ hidden: false, active: "changes" })) });
  renderAt(tabs, cx, 1400);
  for (const [keys, expected] of [[["left"], "tab-a"], [["tab"], "panel-files"]]) {
    tabs.at = null;
    tabs.atIndex = null;
    cx.handle.focus();
    for (const key of keys) press(tabs, cx, key);
    assert.equal(ringOn(tabs, cx), expected);
    const root = tabs.render(cx);
    const ringed = find(root, expected), row = parentOf(root, ringed);
    const band = callArg(ringed, "border");
    const next = row.kids[row.kids.indexOf(ringed) + 1];
    assert.ok(band > 0, expected);
    assert.ok(callArg(face(next), "bg"), `${expected}: its neighbour has no fill`);
    assert.ok(callArg(row, "gap") >= band, `${expected}: gap ${callArg(row, "gap")} under band ${band}`);
  }
  const root = tabs.render(cx);
  const strip = find(root, "tab-scroll"), capsule = find(root, "tab-capsule");
  const holder = capsule.kids.find((kid) => kid.kids.includes(strip));
  assert.ok(callArg(capsule, "gap") + callArg(holder, "mx") + callArg(strip, "px") >= callArg(find(root, "panel-files"), "border"));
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

const glassBar = ({ sidebarHidden = false, panel = null, margin = 10 } = {}) => ({
  id: "root",
  type: "row",
  children: [
    { id: "sidebar", type: "column", hidden: sidebarHidden, size: { px: 268 }, children: [] },
    { id: "work", type: "column", children: [
      { id: "top-bar", type: "row", children: [
        { id: "tabs", type: "block", content: { mod: "sheet-tabs-browser", props: TOOLBAR } },
        { id: "side-panels", type: "block", size: { px: 162 }, content: { mod: "side-panels" } },
      ] },
      { id: "work-body", type: "row", padding: [3, 0], children: [
        { id: "sheet-left-margin", type: "row", size: { px: margin }, hidden: !sidebarHidden, children: [] },
        { id: "sheet-split", type: "row", children: [
          { id: "sheet", type: "row", children: [{ id: "main", type: "block", content: { tab: "active" } }] },
          ...(panel ? [{ id: "panel", type: "row", size: { px: panel }, min: 290, max: 910, children: [] }] : []),
        ] },
        { id: "sheet-right-margin", type: "row", size: { px: 10 }, children: [] },
      ] },
    ] },
  ],
});

const sheetLeft = (layout) => {
  const [sidebar, work] = layout.children;
  const margin = work.children.find((c) => c.id === "work-body").children[0];
  return (sidebar.hidden ? 0 : sidebar.size.px) + (margin.hidden ? 0 : margin.size.px);
};
const toolbarLeft = (layout) => (layout.children[0].hidden ? 0 : layout.children[0].size.px);
const sheetCenter = (layout, window) => {
  const body = layout.children[1].children.find((c) => c.id === "work-body");
  const panel = body.children.find((c) => c.id === "sheet-split").children.find((c) => c.id === "panel");
  const right = body.children.find((c) => c.id === "sheet-right-margin").size.px + (panel ? Math.min(panel.max, Math.max(panel.min, panel.size.px)) : 0);
  return (sheetLeft(layout) + window - right) / 2;
};

for (const sidebarHidden of [false, true]) test(`in the toolbar style, in the Glass shape${sidebarHidden ? " with the sidebar hidden" : ""}, the top bar's lead group starts where the sheet's left edge is`, () => {
  host.layout = () => glassBar({ sidebarHidden });
  const cx = makeCx();
  const root = measuredAt(view(TOOLBAR, cx), cx, 1, glassSizes);
  const bar = find(root, "sheet-tab-row"), lead = find(root, "toolbar-lead");
  const flow = bar.kids.filter((kid) => !kid.calls.some(([call]) => call === "absolute"));
  assert.equal(flow[0], lead);
  assert.ok(face(lead).ids.includes(sidebarHidden ? "restore-sidebar" : "toolbar-title"));
  assert.equal(toolbarLeft(glassBar({ sidebarHidden })) + callArg(bar, "pl"), sheetLeft(glassBar({ sidebarHidden })));
});

test("in the toolbar style, in the Glass shape on macOS with the sidebar hidden, the lead group stays clear of the traffic lights in a window and meets the sheet's left edge in full screen", () => {
  const layout = () => ({ ...glassBar({ sidebarHidden: true }), traffic_lights: [12, 16] });
  host.layout = layout;
  const pl = (fullscreen) => {
    host.window = () => ({ platform: "macos", titlebar: "none", buttons: false, maximized: false, fullscreen });
    const cx = makeCx();
    return callArg(find(measuredAt(view(TOOLBAR, cx), cx, 1, glassSizes), "sheet-tab-row"), "pl");
  };
  assert.ok(pl(false) >= layout().traffic_lights[0] + sheetLeft(layout()), String(pl(false)));
  assert.equal(pl(true), sheetLeft(layout()));
});

test("in the sheet style, the row's leading padding does not follow the sheet's left edge", () => {
  const sheetStyle = (layout) => {
    host.layout = () => layout;
    const cx = makeCx();
    return callArg(find(renderAt(view(null, cx), cx, glassSizes.row), "sheet-tab-row"), "pl");
  };
  assert.equal(sheetStyle(glassBar()), sheetStyle(layoutWith()));
  assert.notEqual(sheetStyle(glassBar()), sheetLeft(glassBar()) - toolbarLeft(glassBar()));
});

function capsuleCenter(root, { row, lead, capsule }, offset = 268) {
  const bar = find(root, "sheet-tab-row");
  const left = callArg(bar, "pl"), right = callArg(bar, "pr");
  const [[side, by] = [null, 0]] = margins(find(root, "tab-capsule"));
  const shift = side === "ml" ? by : -by;
  const start = left + lead + 2 * GAP;
  const free = capsuleRoom({ width: row, left, right, lead, trail: 0 }) - capsule - Math.abs(shift);
  return offset + start + free / 2 + Math.max(shift, 0) + capsule / 2;
}

const GLASS_WINDOW = 1600;
const glassSizes = { row: GLASS_WINDOW - 268 - 162, lead: 116, capsule: 303 };

function measuredAt(tabs, cx, zoom, sizes) {
  host.settings = () => ({ zoom });
  const scaled = Object.fromEntries(Object.entries(sizes).map(([key, width]) => [key, width * zoom]));
  const root = renderAt(tabs, cx, scaled.row);
  handler(find(root, "toolbar-lead"), "on_size_change")({ width: scaled.lead }, cx);
  handler(find(root, "tab-capsule"), "on_size_change")({ width: scaled.capsule }, cx);
  return tabs.render(cx);
}

test("in the toolbar style, in a top bar with the side-panels block, the tab capsule centers over the sheet at a zoom other than 1", () => {
  host.layout = () => glassBar();
  assert.notEqual(sheetCenter(glassBar(), GLASS_WINDOW), GLASS_WINDOW / 2);
  for (const zoom of [1.2, 0.8, 2]) {
    const cx = makeCx();
    const root = measuredAt(view(TOOLBAR, cx), cx, zoom, glassSizes);
    assert.ok(Math.abs(capsuleCenter(root, glassSizes) - sheetCenter(glassBar(), GLASS_WINDOW)) < 0.5, String(zoom));
  }
});

test("in the toolbar style, a zoom change that comes before the row and the capsule are measured again keeps the tab capsule centered over the sheet", () => {
  host.layout = () => glassBar();
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  measuredAt(tabs, cx, 1, glassSizes);
  host.settings = () => ({ zoom: 1.2 });
  assert.ok(Math.abs(capsuleCenter(tabs.render(cx), glassSizes) - sheetCenter(glassBar(), GLASS_WINDOW)) < 0.5);
});

for (const sidebarHidden of [false, true]) test(`in the toolbar style, in the Glass shape${sidebarHidden ? " with the sidebar hidden" : " with the sidebar shown"}, the tab capsule centers over the sheet with no side panel open and with a side panel open at any width it can be dragged to`, () => {
  const window = 2200, sidebar = sidebarHidden ? 0 : 268;
  const sizes = { ...glassSizes, row: window - sidebar - 162 };
  const centers = [null, 378, 290, 640, 910, 1400, 120].map((panel) => {
    const layout = glassBar({ sidebarHidden, panel });
    host.layout = () => layout;
    const cx = makeCx();
    const root = measuredAt(view(TOOLBAR, cx), cx, 1, sizes);
    assert.ok(Math.abs(capsuleCenter(root, sizes, sidebar) - sheetCenter(layout, window)) < 0.5, String(panel));
    return sheetCenter(layout, window);
  });
  assert.equal(new Set(centers).size, 5);
});

test("in the toolbar style, a narrow row keeps the capsule beside the title instead of over it", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  const unmeasured = maxWidth(find(renderAt(tabs, cx, 1000), "toolbar-title"));
  const root = measured(tabs, cx, { row: 1000, lead: 220, trail: 122, capsule: 300 });
  assert.ok(find(root, "toolbar-title"));
  assert.equal(maxWidth(find(root, "toolbar-title")), unmeasured);
  assert.deepEqual(margins(find(root, "tab-capsule")), [["mr", 287]]);
});

const longName = () => [{ ...threeTabs()[0], name: "a space name long enough to need more room than the heading had before it was measured" }];

function capsuleStart(root, { row, lead, capsule }) {
  const bar = find(root, "sheet-tab-row");
  const left = callArg(bar, "pl"), right = callArg(bar, "pr");
  const [[side, by] = [null, 0]] = margins(find(root, "tab-capsule"));
  const shift = side === "ml" ? by : -by;
  const free = capsuleRoom({ width: row, left, right, lead, trail: 0 }) - capsule - Math.abs(shift);
  return left + lead + 2 * GAP + free / 2 + Math.max(shift, 0);
}

for (const sidebarHidden of [false, true]) test(`in the toolbar style, in a top bar with the side-panels block${sidebarHidden ? " and the sidebar hidden" : ""}, the heading may grow until it ends two gaps before the tab capsule centered over the sheet, and a heading that fills that room leaves the capsule centered there`, () => {
  host.layout = () => glassBar({ sidebarHidden });
  host.spaces = longName;
  const sidebar = sidebarHidden ? 0 : 268, window = glassSizes.row + sidebar + 162, center = sheetCenter(glassBar({ sidebarHidden }), window);
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  const unmeasured = maxWidth(find(renderAt(tabs, cx, glassSizes.row), "toolbar-title"));
  const first = measuredAt(tabs, cx, 1, glassSizes);
  const title = maxWidth(find(first, "toolbar-title"));
  assert.ok(title > unmeasured, `${title} ${unmeasured}`);
  const lead = find(first, "toolbar-lead");
  const before = sidebarHidden ? callArg(face(find(lead, "restore-sidebar")), "w") + callArg(lead, "gap") : 0;
  assert.equal(Boolean(find(lead, "restore-sidebar")), sidebarHidden);
  const filled = { ...glassSizes, lead: before + title };
  const root = measuredAt(tabs, cx, 1, filled);
  const start = capsuleStart(root, filled);
  assert.ok(Math.abs(sidebar + start + filled.capsule / 2 - center) < 0.5, String(start));
  assert.equal(start - (callArg(find(root, "sheet-tab-row"), "pl") + filled.lead), 2 * GAP);
  assert.equal(maxWidth(find(root, "toolbar-title")), title);
});

for (const sidebarHidden of [false, true]) test(`in the toolbar style with restore_sidebar false, in the Glass shape with a 76px sheet margin and traffic lights${sidebarHidden ? " and the sidebar hidden" : ""}, the heading starts at the sheet's left edge and may grow until two gaps before the tab capsule, which stays centered over the sheet`, () => {
  const layout = () => ({ ...glassBar({ sidebarHidden, margin: 76 }), traffic_lights: [12, 16] });
  host.layout = layout;
  host.window = () => ({ platform: "macos", titlebar: "none", buttons: false, maximized: false, fullscreen: false });
  host.spaces = longName;
  const sidebar = sidebarHidden ? 0 : 268, window = glassSizes.row + sidebar + 162, center = sheetCenter(layout(), window);
  const cx = makeCx();
  const tabs = view({ ...TOOLBAR, restore_sidebar: false }, cx);
  const first = measuredAt(tabs, cx, 1, glassSizes);
  const bar = find(first, "sheet-tab-row"), lead = find(first, "toolbar-lead");
  assert.equal(find(first, "restore-sidebar"), null);
  assert.ok(face(lead).ids.includes("toolbar-title"));
  assert.equal(toolbarLeft(layout()) + callArg(bar, "pl"), sheetLeft(layout()));
  const filled = { ...glassSizes, lead: maxWidth(find(first, "toolbar-title")) };
  const root = measuredAt(tabs, cx, 1, filled);
  const start = capsuleStart(root, filled);
  assert.ok(Math.abs(sidebar + start + filled.capsule / 2 - center) < 0.5, String(start));
  assert.equal(start - (callArg(find(root, "sheet-tab-row"), "pl") + filled.lead), 2 * GAP);
});

test("in the toolbar style, the subtitle gives way before the space name: the name keeps its width up to the heading's room less the subtitle's gap, and only the subtitle shrinks below its text", () => {
  host.layout = () => glassBar();
  host.spaces = longName;
  const cx = makeCx();
  for (const root of [renderAt(view(TOOLBAR, cx), cx, glassSizes.row), measuredAt(view(TOOLBAR, cx), cx, 1, glassSizes)]) {
    const title = find(root, "toolbar-title");
    const [name, sub] = title.kids;
    const has = (node, call) => node.calls.some(([c]) => c === call);
    assert.ok(has(name, "flex_shrink_0") && !has(sub, "flex_shrink_0"));
    assert.ok(has(sub, "min_w") && has(sub, "truncate") && has(name, "truncate"));
    assert.equal(maxWidth(name) + 2 * callArg(title, "px") + 2 * borders(title) + callArg(title, "gap"), maxWidth(title));
  }
});

const crowded = (activeName) => () => [{ ...longName()[0], tabs: Array.from({ length: 8 }, (_, i) => (
  { id: `t${i}`, active: i === 5, named: true, name: i === 5 ? activeName : `Tab ${i}`, status: null }
)) }];

const dockRight = () => {
  const layout = glassBar();
  layout.children[1].children[0].children.push({ id: "dock", type: "block", size: { px: 1200 }, content: { mod: "dock" } });
  return layout;
};

function feedback(layout, { natural, hidden }, rounds) {
  host.layout = layout;
  host.spaces = crowded(Number.isFinite(natural) ? "Dev server" : "a tab name long enough to fill whatever room the capsule gives it");
  const cx = makeCx();
  const tabs = view(TOOLBAR, cx);
  let root = renderAt(tabs, cx, glassSizes.row);
  let sizes = { lead: glassSizes.lead, capsule: glassSizes.capsule, strip: glassSizes.capsule - 50 };
  const states = [];
  for (let round = 0; round < rounds; round++) {
    tabs.scroll.content = { width: sizes.strip + hidden, height: 28 };
    for (const [id, width] of [["toolbar-lead", sizes.lead], ["tab-capsule", sizes.capsule], ["tab-scroll", sizes.strip]]) handler(find(root, id), "on_size_change")({ width }, cx);
    root = tabs.render(cx);
    const capsule = find(root, "tab-capsule");
    const title = maxWidth(find(root, "toolbar-title")), cap = maxWidth(find(root, "tab-t5"));
    const shown = Math.min(natural, cap);
    const chrome = across(capsule, callArg(face(find(capsule, "tab-new")), "w"));
    const lead = find(root, "toolbar-lead"), restore = find(lead, "restore-sidebar");
    states.push(JSON.stringify({ title, cap, margins: margins(capsule) }));
    sizes = { lead: (restore ? callArg(face(restore), "w") + callArg(lead, "gap") : 0) + title, capsule: shown + chrome, strip: shown + 2 * callArg(find(root, "tab-scroll"), "px") };
  }
  return states;
}

function assertSettles(layout, centred) {
  for (const natural of [120, Infinity]) for (const hidden of [0, 150]) {
    const states = feedback(layout, { natural, hidden }, 8);
    const settled = states.findIndex((state, round) => round > 0 && state === states[round - 1]);
    const at = `${natural} ${hidden}\n${states.join("\n")}`;
    assert.ok(settled > 0 && settled <= 3, at);
    assert.notEqual(states[0], states[settled], at);
    assert.ok(states.slice(settled).every((state) => state === states[settled]), at);
    if (centred && Number.isFinite(natural)) assert.equal(JSON.parse(states[settled]).margins.length, 1, at);
  }
}

test("in the toolbar style, with a long space name and a crowded tab strip in a window whose center lies within the row, feeding the heading and the capsule their rendered widths settles within a few rounds, and one more round changes nothing", () => {
  assertSettles(() => glassBar(), true);
});

test("in the toolbar style, with a long space name and a crowded tab strip in a window whose center would put the capsule past the row's end, feeding the heading and the capsule their rendered widths settles within a few rounds, and one more round changes nothing", () => {
  assertSettles(dockRight, false);
});

test("in the toolbar style, with the sidebar hidden, a long space name and a crowded tab strip, feeding the restore button, its gap and the heading back as the lead and the capsule its rendered width settles within a few rounds, and one more round changes nothing", () => {
  assertSettles(() => glassBar({ sidebarHidden: true }), true);
});

function stripMeasured(tabs, cx, sizes) {
  tabs.scroll.content = { width: sizes.content ?? sizes.strip, height: 28 };
  handler(find(measured(tabs, cx, sizes), "tab-scroll"), "on_size_change")({ width: sizes.strip }, cx);
  return tabs.render(cx);
}

const maxWidth = (node) => node.calls.filter(([call]) => call === "max_w").at(-1)?.[1];
const between = ({ row, lead, trail }) => row - lead - trail - 4 * GAP;

test("in the toolbar style, the active tab is held to the room the capsule has between the title and the buttons, so the strip never clips its ends", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const widths = [120, 220].map((lead) => {
    const cx = makeCx();
    const sizes = { row: 1000, lead, trail: 122, capsule: 300, strip: 250 };
    const width = maxWidth(find(stripMeasured(view(TOOLBAR, cx), cx, sizes), "tab-b"));
    assert.ok(width + sizes.capsule - sizes.strip <= between(sizes), `${lead}: ${width}`);
    return width;
  });
  assert.equal(widths[0] - widths[1], 100);
});

test("in the toolbar style, with the sidebar hidden and the title shown, the active tab is held to the room the capsule has after the restore button and the title at its cap, however far the measured lead grows past them", () => {
  host.layout = () => toolbarBlock(layoutWith({ sidebarHidden: true }));
  host.spaces = longName;
  const row = 1400, trail = 122, strip = 250;
  const caps = [2, 4].map((times) => {
    const cx = makeCx();
    const tabs = view(TOOLBAR, cx);
    const first = renderAt(tabs, cx, row);
    const chrome = across(find(first, "tab-capsule"), callArg(face(find(first, "tab-new")), "w"));
    const capsule = strip - 2 * callArg(find(first, "tab-scroll"), "px") + chrome;
    tabs.scroll.content = { width: strip, height: 28 };
    for (const [id, width] of [["toolbar-lead", row * times / 4], ["toolbar-trail", trail], ["tab-capsule", capsule], ["tab-scroll", strip]]) handler(find(first, id), "on_size_change")({ width }, cx);
    const root = tabs.render(cx);
    const lead = find(root, "toolbar-lead"), bar = find(root, "sheet-tab-row");
    const restore = callArg(face(find(lead, "restore-sidebar")), "w") + callArg(lead, "gap");
    const title = maxWidth(find(root, "toolbar-title"));
    const cap = maxWidth(find(root, "tab-b"));
    const room = capsuleRoom({ width: row, left: callArg(bar, "pl"), right: callArg(bar, "pr"), lead: restore + title, trail });
    const at = JSON.stringify({ times, restore, title, cap, chrome, room });
    assert.ok(restore > 0 && title > 0 && cap > 0, at);
    assert.ok(row * times / 4 > restore + title + 100, at);
    assert.ok(cap + chrome <= room, at);
    return cap;
  });
  assert.equal(caps[0], caps[1]);
});

test("in the toolbar style, a capsule whose strip hides tabs takes no centering margin from the room its tabs need", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const squeezed = { row: 1000, lead: 220, trail: 122, capsule: 300, strip: 250 };
  let cx = makeCx();
  assert.deepEqual(margins(find(stripMeasured(view(TOOLBAR, cx), cx, { ...squeezed, content: 600 }), "tab-capsule")), []);
  cx = makeCx();
  const natural = squeezed.capsule - squeezed.strip + 400;
  const kept = margins(find(stripMeasured(view(TOOLBAR, cx), cx, { ...squeezed, content: 400 }), "tab-capsule"));
  assert.equal(kept.length, 1);
  assert.ok(kept[0][1] + natural <= between(squeezed), JSON.stringify(kept));
});

const callArg = (node, name) => node.calls.find(([call]) => call === name)?.[1] ?? 0;
const borders = (node) => node.calls.filter(([call]) => /^border_\d+$/.test(call)).reduce((sum, [call]) => sum + Number(call.slice("border_".length)), 0);
const across = (node, inner) => inner + 2 * callArg(node, "px") + 2 * borders(node) + callArg(node, "gap") * (node.kids.length - 1);

test("in the toolbar style, before anything in the row is measured, only the active tab is capped, and the capsule around it fits between the title and the buttons", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const cx = makeCx();
  const root = renderAt(view(TOOLBAR, cx), cx, 1000);
  const cap = maxWidth(find(root, "tab-b"));
  assert.ok(cap > 0, String(cap));
  for (const id of ["tab-a", "tab-c"]) assert.equal(maxWidth(find(root, id)), undefined, id);
  const row = find(root, "sheet-tab-row"), capsule = find(root, "tab-capsule"), panels = find(root, "panel-capsule");
  const lead = maxWidth(find(root, "toolbar-title"));
  const trail = across(panels, panels.kids.reduce((sum, button) => sum + callArg(face(button), "w"), 0));
  const chrome = across(capsule, callArg(face(find(capsule, "tab-new")), "w"));
  assert.ok(lead > 0 && trail > 0);
  assert.ok(cap + chrome <= capsuleRoom({ width: 1000, left: callArg(row, "pl"), right: callArg(row, "pr"), lead, trail }), JSON.stringify({ cap, chrome, lead, trail }));
});

test("in the toolbar style, the active tab keeps the estimated cap while the title, the buttons, the tab capsule or the tab strip is not measured", () => {
  host.layout = () => toolbarBlock(layoutWith());
  let cx = makeCx();
  const estimate = maxWidth(find(renderAt(view(TOOLBAR, cx), cx, 1000), "tab-b"));
  const sizes = [["toolbar-lead", 220], ["toolbar-trail", 122], ["tab-capsule", 300], ["tab-scroll", 250]];
  const capWithout = (missing) => {
    cx = makeCx();
    const tabs = view(TOOLBAR, cx);
    const root = renderAt(tabs, cx, 1000);
    for (const [id, width] of sizes) if (id !== missing) handler(find(root, id), "on_size_change")({ width }, cx);
    return maxWidth(find(tabs.render(cx), "tab-b"));
  };
  assert.notEqual(capWithout(null), estimate);
  for (const [missing] of sizes) assert.equal(capWithout(missing), estimate, missing);
});

test("in the toolbar style, the tabs the strip hides count toward the capsule's margin the same way at the window's zoom", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const squeezed = { row: 1000, lead: 220, trail: 122, capsule: 300, strip: 250 };
  const margin = (zoom, content) => {
    host.settings = () => ({ zoom });
    const cx = makeCx();
    const sizes = Object.fromEntries(Object.entries(squeezed).map(([key, width]) => [key, width * zoom]));
    return margins(find(stripMeasured(view(TOOLBAR, cx), cx, { ...sizes, content }), "tab-capsule"));
  };
  const clipped = margin(1, 400);
  assert.notDeepEqual(clipped, margin(1, squeezed.strip));
  assert.deepEqual(margin(2, 400), clipped);
});

test("in the toolbar style, nothing in the scrolling tab strip draws a shadow, which the strip would clip square", () => {
  host.layout = () => toolbarBlock(layoutWith());
  const cx = makeCx();
  const strip = find(stripMeasured(view(TOOLBAR, cx), cx, { row: 1400, lead: 220, trail: 122, capsule: 300, strip: 250 }), "tab-scroll");
  assert.ok(find(strip, "tab-b"));
  assert.deepEqual(all(strip).flatMap((node) => node.calls.filter(([call]) => call.startsWith("shadow"))), []);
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
  assert.ok(toolbar.includes(subtitle(threeTabs()[0].tabs)));
  const sheet = texts(view().render(makeCx()));
  assert.ok(!sheet.includes("orbit-web"));
  assert.ok(!sheet.includes(subtitle(threeTabs()[0].tabs)));
});

test("in the toolbar style, the space name and its subtitle share one line inside a capsule that looks like the tab capsule, and a long name truncates there", () => {
  host.spaces = () => [{ ...threeTabs()[0], name: "a space name long enough to need truncating in the heading" }];
  const root = view(TOOLBAR).render(makeCx());
  const title = find(root, "toolbar-title"), tabsCapsule = find(root, "tab-capsule");
  const look = (node) => ["h", "rounded", "bg", "border_1", "border_color", "shadow_sm"].map((name) => JSON.stringify(node.calls.filter(([call]) => call === name)));
  assert.deepEqual(look(title), look(tabsCapsule));
  assert.ok(look(title).every((calls) => calls !== "[]"));
  assert.equal(title.kind, tabsCapsule.kind);
  const [name, sub] = title.kids;
  assert.deepEqual(texts(name), [host.spaces()[0].name]);
  assert.deepEqual(texts(sub), [subtitle(threeTabs()[0].tabs)]);
  for (const call of ["truncate", "min_w"]) assert.ok(name.calls.some(([c]) => c === call), call);
  assert.ok(callArg(title, "px") * 2 + borders(title) < maxWidth(title));
});

for (const name of ["glass-light", "glass-dark"]) test(`with the ${name} theme, the heading capsule paints only colors the theme defines, as the tab capsule does, and the sheet style still renders`, async () => {
  const { readFile } = await import("node:fs/promises");
  const { colors } = JSON.parse(await readFile(new URL(`../../glass-layout/themes/${name}.json`, import.meta.url), "utf8"));
  host.theme = () => colors;
  const root = view(TOOLBAR).render(makeCx());
  const title = find(root, "toolbar-title"), tabsCapsule = find(root, "tab-capsule");
  const paints = (node) => ["bg", "border_color", "text_color"].flatMap((call) => node.calls.filter(([c]) => c === call).map(([, color]) => color));
  const used = all(title).filter((n) => n.calls).flatMap(paints);
  assert.ok(used.length >= 4 && used.every((color) => Object.values(colors).includes(color)), JSON.stringify(used));
  assert.deepEqual([lastArg(title.calls, "bg"), lastArg(title.calls, "border_color")], [lastArg(tabsCapsule.calls, "bg"), lastArg(tabsCapsule.calls, "border_color")]);
  assert.ok(find(view().render(makeCx()), "sheet-tab-row"));
});

test("in the toolbar style, the heading capsule takes no keyboard focus and no clicks", () => {
  const { tabs, cx } = focusedView(TOOLBAR);
  const root = tabs.render(cx);
  const title = find(root, "toolbar-title");
  assert.ok(title);
  const handlers = ["on_click", "on_mouse_down", "on_mouse_up", "track_focus", "focus", "hover", "tooltip"];
  assert.deepEqual(all(title).flatMap((n) => (n.calls ?? []).filter(([call]) => handlers.includes(call)).map(([call]) => call)), []);
  assert.ok(!tabs.controls.some((c) => c.id === "toolbar-title"));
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

  test(`in ${style}, restore_sidebar false keeps the Show sidebar button out of the row and out of the keyboard's stops while the sidebar is hidden`, () => {
    host.layout = () => layoutWith({ sidebarHidden: true });
    const cx = makeCx();
    const tabs = view({ ...props, restore_sidebar: false }, cx);
    const root = tabs.render(cx);
    assert.equal(find(root, "restore-sidebar"), null);
    assert.ok(find(root, "tab-new"));
    assert.ok(!tabs.controls.some((c) => c.id === "restore-sidebar"));
    const kept = view({ ...props, restore_sidebar: true }, cx);
    assert.ok(find(kept.render(cx), "restore-sidebar"));
    assert.ok(kept.controls.some((c) => c.id === "restore-sidebar"));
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

  test(`in ${style}, the row holds the mod's key context and actions, and without the keyboard its keys element tracks the focus handle`, () => {
    const cx = makeCx();
    const root = view(props, cx).render(cx);
    assert.deepEqual(root.calls.find(([call]) => call === "key_context"), ["key_context", "SheetTabsBrowser"]);
    assert.deepEqual(root.calls.filter(([call]) => call === "on_action").map(([, action]) => action).sort(),
      [...new Set(BINDINGS.map((b) => b.action))].sort());
    assert.deepEqual(holders(root), ["toolbar-keys"]);
    assert.equal(holds(find(root, "toolbar-keys")), cx.handle);
  });

  test(`in ${style}, every frame gives the focus handle to exactly one element inside the row, and with the keyboard that element is the ringed control`, () => {
    const { tabs, cx } = focusedView(props, {
      layout: () => layoutWith({ sidebarHidden: true }),
      window: () => ({ platform: "windows", titlebar: "none", buttons: true, maximized: false, fullscreen: false }),
    });
    renderAt(tabs, cx, 1400);
    for (const keys of [[], ["right"], ["right", "right", "right"], ["tab"], ["tab", "tab"], ["shift-tab"]]) {
      cx.handle.focused = false;
      assert.deepEqual(holders(tabs.render(cx)), ["toolbar-keys"], `${keys}`);
      cx.handle.focus();
      for (const key of keys) press(tabs, cx, key);
      const root = tabs.render(cx);
      assert.equal(holders(root).length, 1, `${keys}`);
      assert.equal(holds(find(root, holders(root)[0])), cx.handle, `${keys}`);
      assert.equal(holders(root)[0], ringOn(tabs, cx), `${keys}`);
    }
  });

  test(`in ${style}, when the keyboard leaves the row, by pane.go, a click elsewhere, Escape or Tab out, the next frame draws no ring, with no render in between`, () => {
    const windows = () => ({ platform: "windows", titlebar: "none", buttons: true, maximized: false, fullscreen: false });
    const { tabs, cx } = focusedView(props, { layout: () => layoutWith({ sidePanels: true, sidebarHidden: true }), window: windows });
    renderAt(tabs, cx, 1400);
    for (const keys of [[], ["right"], ["right", "right", "right"], ["shift-tab"], ["escape"], ["tab"]]) {
      cx.handle.focus();
      tabs.at = null;
      tabs.atIndex = null;
      commands = [];
      for (const key of keys) press(tabs, cx, key);
      const root = tabs.render(cx);
      assert.equal(rings(root).length, 1, `${keys}`);
      cx.handle.focused = false;
      assert.deepEqual(rings(root), [], `${keys}`);
    }
    assert.deepEqual(commands.map(([name]) => name), ["side-panels.focus"]);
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
    const row = find(tabs.render(cx), "sheet-tab-row");
    handler(row, "on_key_down")({ keystroke: "right", key: "right" }, cx);
    handler(row, "on_key_down")({ keystroke: "enter", key: "enter" }, cx);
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

for (const [style, props] of STYLES) {
  test(`in ${style}, with the keys unbound, Enter or Space on a focused control activates it exactly once, and never from the key handler while a control with a click handler holds the keyboard`, async () => {
    const { default: Fresh } = await import(`${MAIN}?unbound-${props.style ?? "sheet"}`);
    const windows = () => ({ platform: "windows", titlebar: "none", buttons: true, maximized: false, fullscreen: false });
    const effects = () => [commands.length, overlays.length];
    const settle = (tabs, cx, id) => {
      reset({ layout: () => layoutWith({ sidebarHidden: true }), window: windows, props: () => props });
      const cx2 = cx ?? makeCx({ bind: () => { throw new Error("no keymap"); } });
      const t = tabs ?? new Fresh();
      if (!tabs) t.init(null, cx2);
      renderAt(t, cx2, 1400);
      cx2.handle.focus();
      t.at = id;
      t.render(cx2);
      commands = [];
      overlays = [];
      return { tabs: t, cx: cx2 };
    };
    const { tabs, cx } = settle(null, null, null);
    const ids = tabs.controls.map((c) => c.id);
    assert.ok(ids.some((id) => id.startsWith("tab-") && id !== "tab-new") && ids.includes("tab-new") && ids.includes("minimize"), JSON.stringify(ids));
    for (const id of ids) {
      for (const keystroke of ["enter", "space"]) {
        settle(tabs, cx, id);
        const root = tabs.render(cx);
        const holder = find(root, holders(root)[0]);
        assert.equal(holder.ids[0], id);
        const click = holder.calls.find(([call]) => call === "on_click")?.[1];
        handler(root, "on_key_down")({ keystroke, key: keystroke }, cx);
        if (click) {
          assert.deepEqual(effects(), [0, 0], `${id} ${keystroke}`);
          click({}, cx);
        }
        const pressed = effects();
        settle(tabs, cx, id);
        tabs.controls.find((c) => c.id === id).activate(cx);
        assert.deepEqual(pressed, effects(), `${id} ${keystroke}`);
        assert.ok(pressed[0] + pressed[1] > 0, `${id} ${keystroke}`);
      }
    }
  });
}

test("when binding the keys fails, the key handler still moves the ring and activates controls", async () => {
  const { default: Fresh } = await import(`${MAIN}?bind-fails`);
  const cx = makeCx({ bind: () => { throw new Error("no keymap"); } });
  const tabs = new Fresh();
  tabs.init(null, cx);
  cx.handle.focus();
  const keyDown = (keystroke) => handler(find(tabs.render(cx), "sheet-tab-row"), "on_key_down")({ keystroke, key: keystroke }, cx);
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

test("edge picks the entry control of the first group, or of the last group for focus-last, and nothing from no controls", () => {
  const controls = [{ id: "s", group: "side" }, { id: "t1", group: "tabs" }, { id: "t2", group: "tabs", entry: true }, { id: "p1", group: "panels" }, { id: "p2", group: "panels" }];
  assert.equal(edge(controls, "focus-first"), "s");
  assert.equal(edge(controls, "focus-last"), "p1");
  assert.equal(edge(controls.slice(1, 3), "focus-first"), "t2");
  assert.equal(edge(controls.slice(1, 3), "focus-last"), "t2");
  assert.equal(edge([], "focus-first"), null);
});

async function deliver(command) {
  commandQueue.shift()(command);
  await new Promise(setImmediate);
}

for (const [style, props] of STYLES) {
  test(`in ${style}, the focus command, which the palette and pane.go send, puts the ring on the active tab, not on the control the row last had`, async () => {
    reset({ layout: () => layoutWith({ sidePanels: true, sidebarHidden: true }) });
    const cx = makeCx();
    const tabs = view(props, cx);
    await deliver("focus");
    assert.equal(ringOn(tabs, cx), "tab-b");
    press(tabs, cx, "right");
    press(tabs, cx, "shift-tab");
    assert.equal(ringOn(tabs, cx), "restore-sidebar");
    cx.handle.focused = false;
    await deliver("focus");
    assert.equal(cx.handle.is_focused(), true);
    assert.equal(ringOn(tabs, cx), "tab-b");
  });

  test(`in ${style}, with the side-panels mod placed, focus-first from that mod puts the ring on the row's first group, Show sidebar included, and focus-last on its last group`, async () => {
    reset({ layout: () => layoutWith({ sidePanels: true, sidebarHidden: true }) });
    const cx = makeCx();
    const tabs = view(props, cx);
    tabs.render(cx);
    await deliver("focus-first");
    assert.equal(cx.handle.is_focused(), true);
    assert.equal(ringOn(tabs, cx), "restore-sidebar");
    press(tabs, cx, "tab");
    press(tabs, cx, "right");
    assert.equal(ringOn(tabs, cx), "close-b");
    cx.handle.focused = false;
    await deliver("focus-last");
    assert.equal(cx.handle.is_focused(), true);
    assert.equal(ringOn(tabs, cx), "tab-b");
    cx.handle.focused = false;
    await deliver("focus-first");
    assert.equal(ringOn(tabs, cx), "restore-sidebar");
  });

  test(`in ${style}, with the side-panels mod placed and the sidebar shown, focus-first and focus-last both put the ring on the active tab`, async () => {
    reset({ layout: () => layoutWith({ sidePanels: true }) });
    const cx = makeCx();
    const tabs = view(props, cx);
    tabs.render(cx);
    press(tabs, cx, "left");
    for (const command of ["focus-first", "focus-last"]) {
      cx.handle.focused = false;
      await deliver(command);
      assert.equal(ringOn(tabs, cx), "tab-b", command);
      press(tabs, cx, "left");
    }
  });

  test(`in ${style}, a layout that places the side-panels mod gets no panel buttons from the tab row, and the row leaves the panel and its memory alone`, () => {
    let shownSpace = "s1";
    reset({
      layout: () => layoutWith({ sidePanels: true, hidden: false, active: "changes" }),
      spaces: () => ["s1", "s2"].map((id) => ({ id, active: id === shownSpace, name: id, tabs: [{ id: `t-${id}`, active: true, named: true, name: id, status: null }] })),
    });
    stored.set("panels", JSON.stringify({ s1: "browser", s2: "files" }));
    const cx = makeCx();
    const tabs = view(props, cx);
    const root = renderAt(tabs, cx, 1400);
    shownSpace = "s2";
    tabs.render(cx);
    shownSpace = "s1";
    tabs.render(cx);
    assert.deepEqual(controlIds(root).filter((id) => id.startsWith("panel-")), []);
    assert.deepEqual(commands, []);
    assert.deepEqual(JSON.parse(stored.get("panels")), { s1: "browser", s2: "files" });
  });

  test(`in ${style}, with the side-panels mod placed on Windows and Linux, the row draws no window buttons and gives them no keyboard group`, () => {
    for (const platform of ["windows", "linux"]) {
      const { tabs, cx } = focusedView(props, {
        layout: () => layoutWith({ sidePanels: true, sidebarHidden: true }),
        window: () => ({ platform, titlebar: "none", buttons: true, maximized: false, fullscreen: false }),
      });
      const root = renderAt(tabs, cx, 1400);
      for (const id of ["minimize", "maximize", "close-window"]) assert.equal(find(root, id), null, `${platform} ${id}`);
      assert.deepEqual([...new Set(tabs.controls.map((c) => c.group))], ["sidebar", "tabs"], platform);
    }
  });

  test(`in ${style}, with the side-panels mod placed, Tab from the last group hands the keyboard to that mod's first group, and Shift-Tab from the first to its last`, () => {
    const windows = () => ({ platform: "windows", titlebar: "none", buttons: true, maximized: false, fullscreen: false });
    const { tabs, cx } = focusedView(props, { layout: () => layoutWith({ sidePanels: true, sidebarHidden: true }), window: windows });
    const handoffs = () => commands.filter(([name]) => name.startsWith("side-panels.")).map(([name]) => name);
    press(tabs, cx, "tab");
    assert.deepEqual(handoffs(), ["side-panels.focus"]);
    press(tabs, cx, "shift-tab");
    assert.equal(ringOn(tabs, cx), "restore-sidebar");
    assert.deepEqual(handoffs(), ["side-panels.focus"]);
    press(tabs, cx, "shift-tab");
    assert.deepEqual(handoffs(), ["side-panels.focus", "side-panels.focus-last"]);
  });

  test(`in ${style}, without the side-panels mod, Tab wraps inside the row and hands the keyboard to no other mod`, () => {
    const { tabs, cx } = focusedView(props);
    for (const key of ["tab", "tab", "tab", "shift-tab", "shift-tab", "shift-tab"]) press(tabs, cx, key);
    assert.deepEqual(commands.filter(([name]) => name.startsWith("side-panels.")), []);
  });
}

const oneTab = () => [{ id: "s1", active: true, name: "orbit-web", tabs: [{ id: "b", active: true, named: true, name: "Dev server", status: null }] }];
const installed = (paths) => async (path) => (paths.includes(path) ? "export default class {}" : null);

async function settled(props, cx) {
  const tabs = view(props, cx);
  await new Promise((resolve) => setImmediate(resolve));
  return tabs;
}

for (const [style, props] of STYLES) {
  test(`in ${style}, with close-tab installed, the last tab's close button and Space open the close-tab dialog for it`, async () => {
    reset({ spaces: oneTab, readTextFile: installed(["/app/mods/close-tab/main.js"]) });
    const cx = makeCx();
    const tabs = await settled(props, cx);
    handler(find(tabs.render(cx), "close-b"), "on_click")({}, cx);
    cx.handle.focus();
    for (const key of ["right", "space"]) press(tabs, cx, key);
    const dialog = { mod: "close-tab", kind: "dialog", width: 460, props: { tab: "b" } };
    assert.deepEqual(overlays, [dialog, dialog]);
    assert.deepEqual(commands, []);
  });

  test(`in ${style}, with close-tab installed, a tab that is not the last one still closes at once`, async () => {
    reset({ readTextFile: installed(["/app/mods/close-tab/main.js"]) });
    const cx = makeCx();
    const tabs = await settled(props, cx);
    handler(find(tabs.render(cx), "close-b"), "on_click")({}, cx);
    assert.deepEqual(commands, [["tab.close", { id: "b" }]]);
    assert.deepEqual(overlays, []);
  });

  test(`in ${style}, with close-tab installed, a right press opens its tab menu`, async () => {
    reset({ readTextFile: installed(["/app/mods/close-tab/main.js"]) });
    const cx = makeCx();
    const tabs = await settled(props, cx);
    handler(find(tabs.render(cx), "tab-c"), "on_mouse_down", "right")({}, cx);
    assert.deepEqual(overlays, [{ mod: "close-tab-menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: "c", space: "s1" } } }]);
  });

  test(`in ${style}, without close-tab, or when its file cannot be read, the last tab closes through Herdr's own question and the menu is Herdr's`, async () => {
    for (const readTextFile of [installed([]), async () => { throw new Error("denied"); }]) {
      reset({ spaces: oneTab, readTextFile });
      const cx = makeCx();
      const tabs = await settled(props, cx);
      handler(find(tabs.render(cx), "close-b"), "on_click")({}, cx);
      handler(find(tabs.render(cx), "tab-b"), "on_mouse_down", "right")({}, cx);
      assert.deepEqual(commands, [["tab.close", { id: "b" }]]);
      assert.deepEqual(overlays, [{ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: "b", space: "s1" } } }]);
    }
  });
}
