import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const element = `const record = globalThis.tabsRecord = globalThis.tabsRecord ?? { calls: [] };
const el = (kind, arg) => {
  const node = { kind, arg, kids: [], ids: [] };
  record.calls.push([kind, arg]);
  const e = new Proxy(node, { get(t, name) {
    if (name in t) return t[name];
    if (name === "then") return undefined;
    return (...a) => {
      record.calls.push([name, ...a]);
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
  "gpui-base": `${element} export const h_flex = () => el('h_flex'); export const ScrollHandle = { new: () => ({ scroll_to_item() {} }) };`,
  herdr: ["spaces", "panes", "run", "openOverlay", "theme", "window", "shared", "layout", "settings"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

globalThis.localStorage = { getItem: () => null, setItem() {} };
globalThis.tabsRecord = { calls: [] };
const { default: Tabs, label, palette } = await import("../mods/tabs-browser/main.js");

const COLORS = ["foreground", "muted", "dim", "working", "blocked", "done", "chrome", "raised", "hover", "selected", "border"];
const fullTheme = Object.fromEntries(COLORS.map((key, i) => [key, `#${String(i).padStart(6, "0")}`]));
const tab = (id, fields) => ({ id, index: 1, active: false, status: null, zoomed: false, named: false, name: "1", ...fields });

let host;
function reset(fields = {}) {
  globalThis.tabsRecord.calls = [];
  host = {
    spaces: () => [{ id: "s1", active: true, tabs: [] }],
    panes: () => [],
    run() {},
    openOverlay() {},
    theme: () => fullTheme,
    window: () => ({ platform: "macos", titlebar: "none", buttons: true, maximized: false, fullscreen: false }),
    shared: () => null,
    layout: () => ({ id: "root", traffic_lights: [12, 18], children: [{ id: "sidebar", size: { px: 200 } }] }),
    settings: () => ({ zoom: 1 }),
    ...fields,
  };
  globalThis.host = host;
}
beforeEach(() => reset());

function render() {
  const view = new Tabs();
  view.init();
  return view.render();
}

function bad(value) {
  return value === null || value === undefined || (typeof value === "number" && !Number.isFinite(value));
}

function badCalls() {
  return globalThis.tabsRecord.calls.filter(([name, ...args]) => !["style", "div", "h_flex", "when"].includes(name) && args.some(bad));
}

function find(node, id) {
  if (node?.ids?.includes(id)) return node;
  for (const child of node?.kids ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

const texts = (node) => (typeof node === "string" ? [node] : (node?.kids ?? []).flatMap(texts));

test("label falls back to the program name when a named tab's name is null, missing or blank", () => {
  const lead = { program: { name: "claude", key: "claude" } };
  for (const name of [null, undefined, "", "  "]) assert.equal(label({ named: true, name }, lead), "claude");
  assert.equal(label({ named: true }, lead), "claude");
});

test("label falls back to Terminal when a named tab has no usable name and no program name", () => {
  for (const lead of [null, undefined, {}, { program: null }, { program: { name: null } }, { program: { name: 7 } }]) {
    assert.equal(label({ named: true, name: null }, lead), "Terminal");
  }
});

test("label keeps a name the person gave", () => {
  assert.equal(label({ named: true, name: "build" }, { program: { name: "claude" } }), "build");
});

test("label of an agent tab survives a null or non-string title", () => {
  const program = { name: "claude", key: "claude", agent: true };
  for (const title of [null, undefined, 42]) {
    const name = label({ named: true, name: null }, { program, title, terminal: "t1" });
    assert.equal(typeof name, "string");
    assert.ok(name.length > 0);
  }
});

test("palette gives a color for every key the tab bar reads when the theme is null, empty or holds null fields", () => {
  for (const theme of [null, undefined, {}, Object.fromEntries(COLORS.map((key) => [key, null])), { foreground: 3, chrome: "red" }]) {
    const t = palette(theme);
    for (const key of COLORS) assert.match(t[key], /^#[0-9a-fA-F]+$/, `${key} of ${JSON.stringify(theme)}`);
  }
});

test("palette keeps the theme's own colors", () => {
  assert.deepEqual(palette(fullTheme), fullTheme);
});

test("a named tab with a null name renders its program name, zoomed or not, with no null value", () => {
  host.spaces = () => [{ id: "s1", active: true, tabs: [tab("a", { named: true, name: null, active: true }), tab("b", { named: true, zoomed: true, name: undefined })] }];
  host.panes = () => [{ tab: "a", program: { name: "claude", key: "claude" } }, { tab: "b", program: null }];
  const root = render();
  assert.deepEqual(texts(find(root, "tab-a")), ["claude"]);
  assert.deepEqual(texts(find(root, "tab-b")), ["Terminal Z"]);
  assert.deepEqual(badCalls(), []);
});

test("the tab bar passes no null value when every Herdr read holds null or missing fields", () => {
  const tabs = [
    tab("a", { named: true, name: null, active: true, status: "blocked", zoomed: true }),
    tab("b", { named: true, status: "working" }),
    tab("c", { named: false, name: null, status: "done" }),
  ];
  const cases = [
    { theme: () => null, settings: () => null, layout: () => null, window: () => null, shared: () => null, panes: () => null },
    { theme: () => ({}), settings: () => ({}), layout: () => ({ traffic_lights: [null] }), shared: () => "files" },
    { theme: () => Object.fromEntries(COLORS.map((key) => [key, null])), settings: () => ({ zoom: null }), layout: () => ({ traffic_lights: [] }) },
    { settings: () => ({ zoom: 0 }), layout: () => ({ traffic_lights: [12], children: [{ id: "sidebar", size: null }] }) },
    { window: () => ({ platform: "windows", buttons: true, maximized: null }), theme: () => ({ foreground: null }) },
    { panes: () => [null, { tab: "a", program: { name: null, agent: true, icon: "x.svg", tint: true }, title: null }] },
  ];
  for (const fields of cases) {
    reset({ spaces: () => [{ id: "s1", active: true, tabs }], ...fields });
    const root = render();
    assert.deepEqual(badCalls(), [], JSON.stringify(Object.keys(fields)));
    for (const id of ["a", "b", "c"]) assert.ok(texts(find(root, `tab-${id}`)).every((s) => s.trim().length > 0));
  }
});

test("the macOS traffic-light padding stays a finite number when the light position or zoom is missing or unusable", () => {
  const layouts = [{ traffic_lights: [] }, { traffic_lights: ["x"] }, { traffic_lights: [null] }];
  const settings = [{ zoom: 0 }, { zoom: null }, {}, null];
  for (const shape of layouts) {
    for (const set of settings) {
      reset({ layout: () => shape, settings: () => set });
      assert.equal(host.window().platform, "macos");
      assert.equal(host.window().titlebar, "none");
      assert.equal(host.window().fullscreen, false);
      render();
      const pads = globalThis.tabsRecord.calls.filter(([name]) => name === "pl");
      assert.ok(pads.length > 0);
      for (const [, value] of pads) assert.ok(Number.isFinite(value), `${JSON.stringify(shape)} ${JSON.stringify(set)}`);
      assert.deepEqual(badCalls(), []);
    }
  }
});

test("the tab bar reaches its theme reads, padding and window buttons in the null cases", () => {
  host.spaces = () => [{ id: "s1", active: true, tabs: [tab("a", { active: true, status: "blocked" }), tab("b", { status: "working" })] }];
  host.theme = () => null;
  host.settings = () => null;
  host.layout = () => ({ id: "root", traffic_lights: [12, 18] });
  render();
  const names = globalThis.tabsRecord.calls.map(([name]) => name);
  for (const name of ["bg", "text_color", "border_color", "pl", "spin"]) assert.ok(names.includes(name), name);
  assert.ok(globalThis.tabsRecord.calls.some(([name, id]) => name === "id" && id === "close-window"));
  assert.ok(globalThis.tabsRecord.calls.some(([name, value]) => name === "pl" && value > 10));
});

test("the tab bar renders with no space, no tabs, and a null spaces list", () => {
  for (const spaces of [() => null, () => [], () => [null, { id: "s1", active: true }]]) {
    globalThis.tabsRecord.calls = [];
    host.spaces = spaces;
    render();
    assert.deepEqual(badCalls(), []);
  }
});
