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
      return e;
    };
  } });
  return e;
};`;
const stubs = {
  "gpui-kit": `${element} export class View {} export const div = () => el('div'); export const svg = (path) => el('svg', path);`,
  "gpui-base": `${element} export const h_flex = () => el('h_flex'); export const v_flex = () => el('v_flex');`,
  herdr: ["run", "props", "closeOverlay", "openOverlay", "theme", "keys", "window", "spaces"].map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: Menu, shortcut } = await import("../mods/close-tab-menu/main.js");

let host, commands, overlays, closed;
function reset(tabs = ["a"]) {
  commands = [];
  overlays = [];
  closed = [];
  host = {
    run: (name, args) => commands.push([name, args]),
    props: () => ({ overlay: "m1", tab: "tab", target: { id: "a", space: "s1" } }),
    closeOverlay: (id) => closed.push(id),
    openOverlay: (spec) => overlays.push(spec),
    theme: () => new Proxy({}, { get: (_t, name) => `#${String(name)}` }),
    keys: () => [{ section: "global", keys: "cmd-w", action: "mod.open:close-tab" }],
    window: () => ({ platform: "macos" }),
    spaces: () => [{ id: "s1", tabs: tabs.map((id) => ({ id })) }],
  };
  globalThis.host = host;
}
beforeEach(() => reset());

const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }) };
const handler = (node, name) => node.calls.find(([call]) => call === name)[1];
function find(node, id) {
  if (node?.ids?.includes(id)) return node;
  for (const child of node?.kids ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}
function menu() {
  const m = new Menu();
  m.init(null, cx);
  return m;
}
const click = (m, i) => handler(find(m.render(cx), `mi-${i}`), "on_click")({}, cx);
const key = (m, k) => handler(m.render(cx), "on_key_down")({ key: k, keystroke: k }, cx);

test("Close on the last tab of a space opens the close-tab dialog for that tab", () => {
  click(menu(), 2);
  assert.deepEqual(overlays, [{ mod: "close-tab", kind: "dialog", width: 460, props: { tab: "a" } }]);
  assert.deepEqual(commands, []);
  assert.deepEqual(closed, ["m1"]);
});

test("Close on a tab that is not the last one closes it at once", () => {
  reset(["a", "b"]);
  click(menu(), 2);
  assert.deepEqual(commands, [["tab.close", { id: "a" }]]);
  assert.deepEqual(overlays, []);
});

test("Rename and New tab act on the clicked tab and its space", () => {
  click(menu(), 0);
  click(menu(), 1);
  assert.deepEqual(commands, [["tab.rename", { id: "a" }], ["tab.new", { space: "s1" }]]);
});

test("the arrows and Enter choose an item, and Escape closes the menu", () => {
  const m = menu();
  for (const k of ["down", "down", "down", "up", "up", "enter"]) key(m, k);
  assert.deepEqual(commands, [["tab.new", { space: "s1" }]]);
  key(menu(), "escape");
  assert.deepEqual(closed, ["m1", "m1"]);
  assert.deepEqual(commands.length, 1);
});

test("the Close item shows a key only when one is bound globally to the close-tab dialog or to tab.close", () => {
  const actions = ["mod.open:close-tab", "tab.close"];
  assert.notEqual(shortcut(actions, [{ section: "global", keys: "cmd-w", action: "mod.open:close-tab" }], true), "");
  assert.notEqual(shortcut(actions, [{ section: "global", keys: "ctrl-shift-w", action: "tab.close" }], false), "");
  assert.equal(shortcut(actions, [{ section: "global", keys: "cmd-w", action: "pane.close" }], true), "");
  assert.equal(shortcut(actions, [{ section: "terminal", keys: "cmd-w", action: "tab.close" }], true), "");
});
