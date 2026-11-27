import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const chain = "const el = (calls = []) => new Proxy({ calls }, { get: (t, k) => k in t ? t[k] : (...a) => { t.calls.push([k, ...a]); return el(t.calls); } });";
const stubs = {
  "gpui-kit": `${chain} export class View {} export const div = () => el();`,
  "gpui-base": `${chain} export const h_flex = () => el();`,
  herdr: ["window", "checking", "props", "theme", "openOverlay", "closeOverlay"]
    .map((name) => `export const ${name} = (...a) => globalThis.host.${name}(...a);`).join("\n"),
};
const hooks = `const stubs = ${JSON.stringify(stubs)};
export async function resolve(specifier, context, next) {
  if (Object.hasOwn(stubs, specifier)) return { url: "data:text/javascript," + encodeURIComponent(stubs[specifier]), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const { default: CopyIndicator } = await import("../mods/copy-indicator/main.js");
const { PILL, POLL_MS, SHOW_MS, OFFSET } = await import("../mods/copy-indicator/copy.js");

let win, isChecking, clipboard, reads, opened, closed, ownProps;

beforeEach(() => {
  win = { visible: true, active: true };
  isChecking = false;
  clipboard = "old";
  reads = 0;
  opened = [];
  closed = [];
  ownProps = {};
  globalThis.host = {
    window: () => win,
    checking: () => isChecking,
    props: () => ownProps,
    theme: () => ({}),
    openOverlay: (spec) => { opened.push(spec); return `o${opened.length}`; },
    closeOverlay: (id) => { closed.push(id); return null; },
  };
});

function context() {
  const tasks = [];
  const task = (kind, ms, handler) => {
    const t = { kind, ms, handler, cancelled: false, cancel() { t.cancelled = true; }, is_done: () => t.cancelled };
    tasks.push(t);
    return t;
  };
  const cx = {
    tasks,
    notified: 0,
    notify() { cx.notified++; },
    read_from_clipboard: () => { reads++; return clipboard; },
    timer: { every: (ms, h) => task("every", ms, h), after: (ms, h) => task("after", ms, h) },
  };
  cx.fire = (t) => t.handler(cx);
  cx.polls = () => tasks.filter((t) => t.kind === "every");
  cx.closers = () => tasks.filter((t) => t.kind === "after");
  return cx;
}

function indicator() {
  const view = new CopyIndicator();
  const cx = context();
  view.init({}, cx);
  return { view, cx };
}

function moveTo(view, cx, position) {
  const handler = view.render(cx).calls.find(([k]) => k === "on_window_mouse_move")[1];
  handler({ position, local_position: { x: 0, y: 0 } }, cx);
}

test("the view starts one poll and reads the clipboard as its baseline", () => {
  const { cx } = indicator();
  assert.equal(cx.polls().length, 1);
  assert.equal(cx.polls()[0].ms, POLL_MS);
  assert.equal(reads, 1);
  assert.deepEqual(opened, []);
});

test("any clipboard change while Herdr is active opens the pill and closes it after SHOW_MS", () => {
  const { view, cx } = indicator();
  clipboard = "copied with Shift-drag in a program that takes the mouse";
  cx.fire(cx.polls()[0]);
  assert.equal(opened.length, 1);
  assert.equal(cx.closers()[0].ms, SHOW_MS);
  assert.deepEqual(closed, []);
  cx.fire(cx.closers()[0]);
  assert.deepEqual(closed, ["o1"]);
  assert.equal(view.pill, null);
});

test("ticks with an unchanged clipboard open nothing", () => {
  const { cx } = indicator();
  cx.fire(cx.polls()[0]);
  cx.fire(cx.polls()[0]);
  assert.equal(reads, 3);
  assert.deepEqual(opened, []);
});

test("Cmd+C of the text the clipboard already holds opens nothing more", () => {
  const { cx } = indicator();
  clipboard = "copied on release";
  cx.fire(cx.polls()[0]);
  cx.fire(cx.polls()[0]);
  assert.equal(opened.length, 1);
});

test("the pill opens offset from the last pointer position the window reported", () => {
  const { view, cx } = indicator();
  moveTo(view, cx, { x: 40, y: 30 });
  moveTo(view, cx, { x: 300, y: 200 });
  clipboard = "new";
  cx.fire(cx.polls()[0]);
  assert.deepEqual(opened[0].at, { x: 300 + OFFSET, y: 200 + OFFSET });
  assert.equal(opened[0].kind, "window");
});

test("with no pointer move seen yet, the pill falls back to Herdr's pointer placement", () => {
  const { cx } = indicator();
  clipboard = "new";
  cx.fire(cx.polls()[0]);
  assert.deepEqual(opened, [PILL]);
});

test("pointer moves and polling never redraw the view", () => {
  const { view, cx } = indicator();
  moveTo(view, cx, { x: 10, y: 10 });
  clipboard = "new";
  cx.fire(cx.polls()[0]);
  cx.fire(cx.closers()[0]);
  assert.equal(cx.notified, 0);
});

test("a second copy while the pill shows replaces it, and the first closer does nothing", () => {
  const { cx } = indicator();
  clipboard = "one";
  cx.fire(cx.polls()[0]);
  clipboard = "two";
  cx.fire(cx.polls()[0]);
  assert.equal(opened.length, 2);
  assert.deepEqual(closed, ["o1"]);
  assert.equal(cx.closers()[0].cancelled, true);
  cx.fire(cx.closers()[0]);
  assert.deepEqual(closed, ["o1"]);
  cx.fire(cx.closers()[1]);
  assert.deepEqual(closed, ["o1", "o2"]);
});

test("a hidden window reads nothing and shows nothing", () => {
  win = { visible: false, active: false };
  const { cx } = indicator();
  clipboard = "new";
  cx.fire(cx.polls()[0]);
  assert.equal(reads, 0);
  assert.deepEqual(opened, []);
});

test("another app's copy while Herdr is inactive shows no pill when Herdr comes back", () => {
  const { cx } = indicator();
  win = { visible: true, active: false };
  clipboard = "from another app";
  cx.fire(cx.polls()[0]);
  assert.equal(reads, 1);
  win = { visible: true, active: true };
  cx.fire(cx.polls()[0]);
  cx.fire(cx.polls()[0]);
  assert.deepEqual(opened, []);
  clipboard = "copied in Herdr";
  cx.fire(cx.polls()[0]);
  assert.equal(opened.length, 1);
});

test("a copy made before the first read after Herdr comes back shows no pill", () => {
  const { cx } = indicator();
  win = { visible: false, active: false };
  cx.fire(cx.polls()[0]);
  win = { visible: true, active: true };
  clipboard = "copied right after the window showed";
  cx.fire(cx.polls()[0]);
  assert.deepEqual(opened, []);
});

test("a check starts no timer and reads nothing", () => {
  isChecking = true;
  const { view, cx } = indicator();
  view.render(cx);
  assert.deepEqual(cx.tasks, []);
  assert.equal(reads, 0);
});

test("closing the view cancels the poll and closes a showing pill", () => {
  const { view, cx } = indicator();
  clipboard = "new";
  cx.fire(cx.polls()[0]);
  view.close();
  assert.equal(cx.polls()[0].cancelled, true);
  assert.equal(cx.closers()[0].cancelled, true);
  assert.deepEqual(closed, ["o1"]);
});

test("closing the view with no pill showing cancels the poll and closes nothing", () => {
  const { view, cx } = indicator();
  assert.doesNotThrow(() => view.close());
  assert.equal(cx.polls()[0].cancelled, true);
  assert.deepEqual(closed, []);
  assert.equal(view.pill, null);
});

test("the pill copy shows a check and Copied, and starts no timer", () => {
  ownProps = { pill: true };
  const { view, cx } = indicator();
  const pill = view.render(cx);
  assert.deepEqual(cx.tasks, []);
  assert.equal(reads, 0);
  const children = pill.calls.filter(([k]) => k === "child").map(([, c]) => c.calls);
  assert.deepEqual(children.map((c) => c.find(([k]) => k === "child")[1]), ["✓", "Copied"]);
});
