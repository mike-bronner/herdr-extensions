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
  "gpui-base": `${element} export const h_flex = () => el('h_flex'); export const v_flex = () => el('v_flex'); export const Button = { new: (id) => el('button', id) }; export const Scrollbar = { horizontal: (id) => el('scrollbar', id) }; export const ScrollHandle = { new: () => ({ scroll_to_item() {}, content_size: () => ({ width: 0, height: 0 }) }) };`,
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
const { default: Tabs } = await import("../mods/sheet-tabs-browser/main.js");

const COLORS = ["background", "foreground", "muted", "dim", "accent", "working", "blocked", "done", "raised", "hover", "selected", "border"];
const fullTheme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i + 1).padStart(6, "0")}`]));

const layoutWith = ({ ids = ["files", "changes", "browser"], hidden = true, active = "files" } = {}) => ({
  id: "root",
  type: "row",
  children: [
    { id: "sidebar", type: "column", size: { px: 268 }, children: [] },
    { id: "work", type: "column", children: [
      { id: "tabs", type: "block", content: { mod: "sheet-tabs-browser" } },
      { id: "work-body", type: "row", children: [
        { id: "sheet", type: "row", children: [
          { id: "main", type: "block", content: { tab: "active" } },
          { id: "panel", type: "column", hidden, children: [
            { id: "panel-body", type: "stack", active, children: ids.map((id) => ({ id, type: "block", content: { mod: id } })) },
          ] },
        ] },
      ] },
    ] },
  ],
});

let host, commands;
function reset(fields = {}) {
  stored = new Map();
  commands = [];
  host = {
    spaces: () => [{ id: "s1", active: true, tabs: [{ id: "a", active: true, named: true, name: "build", status: null, zoomed: false }] }],
    panes: () => [],
    checking: () => false,
    run: (name, args) => { commands.push([name, args]); },
    openOverlay() {},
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
    nextCommand: () => new Promise(() => {}),
    ...fields,
  };
  globalThis.host = host;
}
beforeEach(() => reset());

const handle = { focus() {}, is_focused: () => false };
const cx = { timer: { after() {} }, notify() {}, stop_propagation() {}, focus_handle: () => handle, bind_keys() {}, spawn() {} };

function find(node, id) {
  if (node?.ids?.includes(id)) return node;
  for (const child of node?.kids ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const texts = (node) => (typeof node === "string" ? [node] : (node?.kids ?? []).flatMap(texts));
const handler = (node, name) => node.calls.find(([call]) => call === name)[1];
const PANELS = ["files", "changes", "browser"];

function view() {
  const tabs = new Tabs();
  tabs.init(null, cx);
  return tabs;
}

function renderAt(tabs, width) {
  handler(tabs.render(cx), "on_size_change")({ width }, cx);
  return tabs.render(cx);
}

const panelButtons = (node) => [...(node?.ids ?? []).filter((id) => id.startsWith("panel-")), ...(node?.kids ?? []).flatMap(panelButtons)];

function looks(node) {
  const skip = ["id", "accessibility_label", "tooltip", "child", "children", "on_click", "on_mouse_down", "when"];
  return node.calls.filter(([name]) => !skip.includes(name)).map((call) => call.map((v) => (typeof v === "function" ? "fn" : v)));
}

function state(root, id) {
  const node = find(root, `panel-${id}`);
  if (!node) return "none";
  return node.kids.some((kid) => typeof kid === "string") ? "labels" : "icons";
}

test("the tab row shows Files, Changes and Browser, in that order, when panel-body holds all three", () => {
  const root = view().render(cx);
  assert.deepEqual(panelButtons(root), ["panel-files", "panel-changes", "panel-browser"]);
  assert.ok(texts(find(root, "panel-browser")).length === 1);
});

test("the tab row shows no Browser button when panel-body has no browser block", () => {
  host.layout = () => layoutWith({ ids: ["files", "changes"] });
  assert.deepEqual(panelButtons(view().render(cx)), ["panel-files", "panel-changes"]);
});

test("the Browser button shows beside only the panels the workspace picked", () => {
  host.shared = (key) => (key === "workspace.panels" ? ["changes"] : null);
  assert.deepEqual(panelButtons(view().render(cx)), ["panel-changes", "panel-browser"]);
});

test("a workspace panel list that is not a list reads as Files and Changes", () => {
  for (const picked of ["browser", 7, {}]) {
    reset({ shared: (key) => (key === "workspace.panels" ? picked : null) });
    assert.deepEqual(panelButtons(view().render(cx)), ["panel-files", "panel-changes", "panel-browser"], JSON.stringify(picked));
  }
});

test("clicking Browser with the panel hidden selects the browser block and shows the panel", () => {
  const root = view().render(cx);
  commands = [];
  handler(find(root, "panel-browser"), "on_click")({}, cx);
  assert.deepEqual(commands, [["layout.select", { stack: "panel-body", child: "browser" }], ["layout.show", { id: "panel" }]]);
});

test("clicking Browser while another panel shows switches the panel to the browser block", () => {
  host.layout = () => layoutWith({ hidden: false, active: "changes" });
  const root = view().render(cx);
  commands = [];
  handler(find(root, "panel-browser"), "on_click")({}, cx);
  assert.deepEqual(commands, [["layout.select", { stack: "panel-body", child: "browser" }], ["layout.show", { id: "panel" }]]);
});

test("clicking Browser while the browser shows hides the panel", () => {
  host.layout = () => layoutWith({ hidden: false, active: "browser" });
  const root = view().render(cx);
  commands = [];
  handler(find(root, "panel-browser"), "on_click")({}, cx);
  assert.deepEqual(commands, [["layout.hide", { id: "panel" }]]);
});

test("the Browser button looks active and inactive exactly as Files does", () => {
  for (const id of PANELS) {
    reset({ layout: () => layoutWith({ hidden: false, active: id }) });
    const root = view().render(cx);
    const others = PANELS.filter((other) => other !== id);
    assert.notDeepEqual(looks(find(root, `panel-${id}`)), looks(find(root, `panel-${others[0]}`)), id);
    for (const other of others) assert.deepEqual(looks(find(root, `panel-${other}`)), looks(find(root, `panel-${others[0]}`)), `${other} beside ${id}`);
  }
  host.layout = () => layoutWith({ hidden: false, active: "files" });
  const filesOn = looks(find(view().render(cx), "panel-files"));
  host.layout = () => layoutWith({ hidden: false, active: "browser" });
  assert.deepEqual(looks(find(view().render(cx), "panel-browser")), filesOn);
});

test("a hidden panel leaves no button active", () => {
  const root = view().render(cx);
  const [first, ...rest] = PANELS.map((id) => looks(find(root, `panel-${id}`)));
  for (const other of rest) assert.deepEqual(other, first);
  host.layout = () => layoutWith({ hidden: false, active: "files" });
  assert.notDeepEqual(looks(find(view().render(cx), "panel-files")), first);
});

test("switching to a space that last showed the browser shows it again", () => {
  let current = "s1";
  host.spaces = () => ["s1", "s2"].map((id) => ({ id, active: id === current, tabs: [] }));
  stored.set("panels", JSON.stringify({ s2: "browser" }));
  const tabs = view();
  tabs.render(cx);
  commands = [];
  current = "s2";
  tabs.render(cx);
  assert.deepEqual(commands, [["layout.select", { stack: "panel-body", child: "browser" }], ["layout.show", { id: "panel" }]]);
});

test("switching to a space that last showed the browser hides the panel when the layout has no browser block", () => {
  let current = "s1";
  host.spaces = () => ["s1", "s2"].map((id) => ({ id, active: id === current, tabs: [] }));
  host.layout = () => layoutWith({ ids: ["files", "changes"], hidden: false, active: "files" });
  stored.set("panels", JSON.stringify({ s2: "browser" }));
  const tabs = view();
  tabs.render(cx);
  commands = [];
  current = "s2";
  tabs.render(cx);
  assert.deepEqual(commands, [["layout.hide", { id: "panel" }]]);
});

function steps(ids) {
  host.layout = () => layoutWith({ ids });
  const tabs = view();
  const seen = [];
  for (let width = 60; width <= 1200; width++) {
    const root = renderAt(tabs, width);
    const states = ids.map((id) => state(root, id));
    assert.equal(new Set(states).size, 1, `${ids} at ${width}: ${states}`);
    if (seen.at(-1)?.state !== states[0]) seen.push({ state: states[0], from: width });
  }
  return seen;
}

test("the panel buttons go from none to icons to labels as the row widens, all together, Browser included", () => {
  for (const ids of [["files", "changes"], ["files", "changes", "browser"]]) {
    assert.deepEqual(steps(ids).map((step) => step.state), ["none", "icons", "labels"], ids.join());
  }
});

test("the Browser button needs more room before the row shows icons, and more again before it shows labels", () => {
  const without = Object.fromEntries(steps(["files", "changes"]).map((step) => [step.state, step.from]));
  const withBrowser = Object.fromEntries(steps(["files", "changes", "browser"]).map((step) => [step.state, step.from]));
  assert.ok(withBrowser.icons > without.icons, JSON.stringify({ without, withBrowser }));
  assert.ok(withBrowser.labels > without.labels, JSON.stringify({ without, withBrowser }));
  assert.ok(withBrowser.labels - without.labels > withBrowser.icons - without.icons, JSON.stringify({ without, withBrowser }));
});

const painted = (node) => (node && typeof node === "object" ? [...node.calls.flatMap(([, ...args]) => args.filter((v) => typeof v === "string")), ...node.kids.flatMap(painted)] : []);
const twoTabs = () => [{ id: "s1", active: true, name: "orbit-web", tabs: [
  { id: "a", active: true, named: true, name: "build", status: null },
  { id: "b", active: false, named: true, name: "review", status: "blocked" },
] }];

for (const [style, props] of [["sheet", null], ["toolbar", { style: "toolbar" }]]) {
  test(`the ${style} style paints the theme's surface, and never its background, when that background is translucent`, () => {
    const clear = { ...fullTheme, background: "#0a0b0c00", surface: "#0a0b0d" };
    reset({ theme: () => clear, props: () => props, spaces: twoTabs });
    const used = painted(renderAt(view(), 1200));
    assert.ok(!used.includes(clear.background));
    assert.ok(used.includes(clear.surface));
  });

  test(`the ${style} style keeps painting an opaque background, written with or without an ff alpha`, () => {
    for (const background of ["#0a0b0c", "#0a0b0cff"]) {
      reset({ theme: () => ({ ...fullTheme, background, surface: "#0a0b0d" }), props: () => props, spaces: twoTabs });
      const used = painted(renderAt(view(), 1200));
      assert.ok(used.includes(background), background);
      assert.ok(!used.includes("#0a0b0d"), background);
    }
  });
}
