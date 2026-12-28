import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const chain = "const el = (calls = []) => new Proxy({ calls }, { get: (t, k) => k in t ? t[k] : (...a) => { t.calls.push([k, ...a]); return el(t.calls); } });";
const stubs = {
  "gpui-kit": `${chain} export class View {} export const div = () => el();`,
  "gpui-base": `${chain}
    export const v_flex = () => el();
    export const h_flex = () => el();
    export const Input = { new: () => el() };
    export const Scrollbar = { vertical: () => el() };
    export const ScrollHandle = { new: () => ({ scroll_to_item() {} }) };
    export const InputState = { new: () => globalThis.host.input() };`,
  herdr: ["spaces", "panes", "machines", "run", "exec", "home", "appHome", "theme", "props", "closeOverlay", "readTextFile", "notify", "checking", "shared", "setShared"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { TAB_BINDINGS } = await import("../../mods/project-finder/picker.js");

let runs = 0;
const appRun = async () => (await import(`../../mods/project-finder/main.js?run=${++runs}`)).default;

let isChecking, notices;

beforeEach(() => {
  isChecking = false;
  notices = [];
  globalThis.host = {
    checking: () => isChecking,
    props: () => ({ overlay: "o1" }),
    notify: (n) => notices.push(n),
    theme: () => ({}),
    input: () => {
      const input = { text: "", handlers: {}, value: () => input.text, focus() {}, on: (event, handler) => { input.handlers[event] = handler; } };
      return input;
    },
  };
});

function context(bind = () => {}) {
  const cx = {
    bound: [],
    notified: 0,
    notify() { cx.notified++; },
    focus_handle: () => ({ focus() {} }),
    bind_keys: (bindings) => { cx.bound.push(bindings); bind(bindings); },
    timer: { after() {} },
    spawn() {},
  };
  return cx;
}

function open(Finder, cx = context()) {
  const view = new Finder();
  view.init({}, cx);
  return { view, cx };
}

const rootCalls = (view) => view.render().calls;
const action = (view, name) => rootCalls(view).find(([k, a]) => k === "on_action" && a === name)[2];
const tab = (view, cx) => action(view, "project_finder_toggle_down")({}, cx);
const shiftTab = (view, cx) => action(view, "project_finder_toggle_up")({}, cx);

async function listed(count) {
  const { view, cx } = open(await appRun());
  view.entries = Array.from({ length: count }, (_, i) => ({ path: `/p${i}`, label: `p${i}`, kind: "repo", age: "1d", selected: false }));
  view.input.handlers.change({}, cx);
  return { view, cx, checked: () => view.entries.map((e) => e.selected) };
}

test("two opens in one app run bind tab and shift-tab once", async () => {
  const Finder = await appRun();
  const first = open(Finder);
  const second = open(Finder);
  assert.deepEqual(first.cx.bound, [TAB_BINDINGS]);
  assert.deepEqual(second.cx.bound, []);
  assert.deepEqual(notices, []);
});

test("a failed bind shows a warning with the error text, and the next open binds again", async () => {
  const Finder = await appRun();
  const failed = open(Finder, context(() => { throw new Error("keymap is locked"); }));
  assert.equal(failed.cx.bound.length, 1);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].level, "warning");
  assert.match(notices[0].body, /keymap is locked/);
  const retried = open(Finder);
  const after = open(Finder);
  assert.deepEqual(retried.cx.bound, [TAB_BINDINGS]);
  assert.deepEqual(after.cx.bound, []);
  assert.equal(notices.length, 1);
});

test("an open under checking binds nothing, and the next real open still binds", async () => {
  const Finder = await appRun();
  isChecking = true;
  const checked = open(Finder);
  isChecking = false;
  const real = open(Finder);
  assert.deepEqual(checked.cx.bound, []);
  assert.deepEqual(real.cx.bound, [TAB_BINDINGS]);
});

test("open binds tab to toggle down and shift-tab to toggle up, inside the filter input and outside it, and nothing else", async () => {
  const { cx } = open(await appRun());
  const triples = cx.bound.flat().map(({ context, keystroke, action }) => [context, keystroke, action]);
  assert.deepEqual(triples.sort(), [
    ["ProjectFinder > Input", "shift-tab", "project_finder_toggle_up"],
    ["ProjectFinder > Input", "tab", "project_finder_toggle_down"],
    ["ProjectFinder", "shift-tab", "project_finder_toggle_up"],
    ["ProjectFinder", "tab", "project_finder_toggle_down"],
  ]);
});

test("the panel root declares the context every tab binding names, and handles every bound action", async () => {
  const { view } = open(await appRun());
  const calls = rootCalls(view);
  const contexts = calls.filter(([k]) => k === "key_context").map(([, c]) => c);
  const handled = calls.filter(([k]) => k === "on_action").map(([, a]) => a);
  assert.deepEqual(contexts, ["ProjectFinder"]);
  assert.deepEqual([...new Set(TAB_BINDINGS.map((b) => b.keystroke))].sort(), ["shift-tab", "tab"]);
  assert.ok(TAB_BINDINGS.every((b) => b.context.startsWith(contexts[0])));
  assert.deepEqual([...new Set(TAB_BINDINGS.map((b) => b.action))].sort(), [...handled].sort());
});

test("tab on the middle row checks that row once and moves the cursor one row down", async () => {
  const { view, cx, checked } = await listed(3);
  view.at = 1;
  tab(view, cx);
  assert.deepEqual(checked(), [false, true, false]);
  assert.equal(view.at, 2);
  assert.ok(cx.notified > 0);
});

test("shift-tab on the middle row checks that row once and moves the cursor one row up", async () => {
  const { view, cx, checked } = await listed(3);
  view.at = 1;
  shiftTab(view, cx);
  assert.deepEqual(checked(), [false, true, false]);
  assert.equal(view.at, 0);
});

test("tab on a checked row unchecks it once", async () => {
  const { view, cx, checked } = await listed(3);
  view.entries[0].selected = true;
  tab(view, cx);
  assert.deepEqual(checked(), [false, false, false]);
  assert.equal(view.at, 1);
});

test("tab on the last row and shift-tab on the first toggle the row and leave the cursor there", async () => {
  const { view, cx, checked } = await listed(3);
  view.at = 2;
  tab(view, cx);
  assert.deepEqual(checked(), [false, false, true]);
  assert.equal(view.at, 2);
  view.at = 0;
  shiftTab(view, cx);
  assert.deepEqual(checked(), [true, false, true]);
  assert.equal(view.at, 0);
});

test("tab and shift-tab on an empty list change nothing and do not throw", async () => {
  const { view, cx } = open(await appRun());
  tab(view, cx);
  shiftTab(view, cx);
  assert.equal(view.entries, undefined);
  assert.equal(view.at, 0);

  const filteredOut = await listed(2);
  filteredOut.view.input.text = "no such project";
  filteredOut.view.input.handlers.change({}, filteredOut.cx);
  assert.deepEqual(filteredOut.view.shown, []);
  tab(filteredOut.view, filteredOut.cx);
  shiftTab(filteredOut.view, filteredOut.cx);
  assert.deepEqual(filteredOut.checked(), [false, false]);
  assert.equal(filteredOut.view.at, 0);
});

test("tab on a filtered list checks the entry behind the cursor row and no other entry", async () => {
  const { view, cx, checked } = await listed(3);
  view.input.text = "p2";
  view.input.handlers.change({}, cx);
  assert.deepEqual(view.shown.map((r) => r.index), [2]);
  assert.equal(view.at, 0);
  tab(view, cx);
  assert.deepEqual(checked(), [false, false, true]);
  assert.equal(view.at, 0);
});
