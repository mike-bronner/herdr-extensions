import { test } from "node:test";
import assert from "node:assert/strict";
import { FocusPool } from "../mods/usage/focus.js";

function context() {
  const cx = {
    handles: [],
    later: [],
    notified: 0,
    notify() { cx.notified++; },
    timer: { after: (ms, handler) => cx.later.push({ ms, handler }) },
    focus_handle() {
      const h = { focused: false, focus() { for (const x of cx.handles) x.focused = false; h.focused = true; }, is_focused: () => h.focused };
      cx.handles.push(h);
      return h;
    },
  };
  cx.run = () => {
    const due = cx.later.splice(0);
    for (const { handler } of due) handler(cx);
    return due.length;
  };
  return cx;
}

function pool(count = 2) {
  const cx = context();
  const fallback = cx.focus_handle();
  return { cx, fallback, pool: new FocusPool(cx, count, fallback) };
}

test("each id gets its own handle in order, keeps it while it stays, and asks for nothing more while the pool is large enough", () => {
  const { cx, pool: p } = pool(3);
  p.sync(["total", "a", "b"], cx);
  const [total, a, b] = ["total", "a", "b"].map((id) => p.get(id));
  assert.equal(new Set([total, a, b]).size, 3);
  assert.ok([total, a, b].every((h) => cx.handles.includes(h)));
  p.sync(["total", "b", "a"], cx);
  assert.equal(p.get("a"), a);
  assert.equal(p.get("b"), b);
  assert.equal(p.get("c"), null);
  assert.equal(cx.later.length, 0);
});

test("ids beyond the pool wait one turn for a handle, made in one timer from that turn's context, and then redraw", () => {
  const { cx, pool: p } = pool(1);
  p.sync(["total", "a", "b"], cx);
  p.sync(["total", "a", "b"], cx);
  assert.notEqual(p.get("total"), null);
  assert.equal(p.get("a"), null);
  assert.equal(p.get("b"), null);
  assert.equal(cx.later.length, 1);
  assert.equal(cx.later[0].ms, 0);
  const made = cx.handles.length;
  const later = context();
  cx.later[0].handler(later);
  assert.equal(later.handles.length, 2);
  assert.equal(cx.handles.length, made);
  assert.ok(later.handles.includes(p.get("a")) && later.handles.includes(p.get("b")));
  assert.equal(later.notified, 1);
  p.sync(["total", "a", "b", "c"], cx);
  assert.equal(cx.later.length, 2);
});

test("without a context a draw hands out what the pool holds and starts no timer", () => {
  const { cx, pool: p } = pool(1);
  p.sync(["total", "a"], null);
  assert.notEqual(p.get("total"), null);
  assert.equal(p.get("a"), null);
  assert.equal(cx.later.length, 0);
});

test("a handle whose id is gone goes back to the pool for the next id, unless it has the keyboard", () => {
  const { cx, pool: p } = pool(2);
  p.sync(["total", "a"], cx);
  const a = p.get("a");
  p.sync(["total"], cx);
  assert.equal(p.focused(), undefined);
  assert.equal(cx.later.length, 0);
  p.sync(["total", "b"], cx);
  assert.equal(p.get("b"), a);
});

test("when the chart with the keyboard goes, the keyboard moves to the chart that took its place, or the last one, or the fallback", () => {
  for (const [before, after, want] of [
    [["total", "a", "b"], ["total", "b"], "b"],
    [["total", "a", "b"], ["total", "a"], "a"],
    [["total", "a"], [], null],
  ]) {
    const { cx, fallback, pool: p } = pool(3);
    p.sync(before, cx);
    const gone = before.find((id) => !after.includes(id) && id !== "total") ?? "total";
    const held = p.get(gone);
    held.focus();
    assert.equal(p.focused(), gone);
    p.sync(after, cx);
    assert.equal(p.focused(), undefined);
    assert.ok(after.every((id) => p.get(id) !== held), `${after}`);
    assert.equal(cx.run(), 1);
    if (want === null) assert.equal(fallback.focused, true);
    else assert.equal(p.focused(), want);
    assert.equal(held.focused, false);
    assert.equal(cx.notified, 1);
    p.sync([...after, "c", "d", "e"], cx);
    assert.ok(["c", "d", "e"].some((id) => p.get(id) === held));
  }
});

test("a keyboard moved elsewhere before the timer runs stays where it went", () => {
  const { cx, fallback, pool: p } = pool(3);
  p.sync(["total", "a"], cx);
  p.get("a").focus();
  p.sync(["total"], cx);
  const elsewhere = cx.focus_handle();
  elsewhere.focus();
  cx.run();
  assert.equal(elsewhere.focused, true);
  assert.equal(fallback.focused, false);
  assert.equal(p.focused(), undefined);
});

test("when the target chart goes too before the timer runs, the keyboard goes to the chart now in its place", () => {
  const { cx, fallback, pool: p } = pool(4);
  p.sync(["total", "a", "b", "c"], cx);
  p.get("a").focus();
  p.sync(["total", "b", "c"], cx);
  p.sync(["total", "c"], cx);
  cx.run();
  assert.equal(p.focused(), "c");
  assert.equal(fallback.focused, false);
});

test("a target that stays while a new chart arrives before the timer runs keeps the keyboard", () => {
  const { cx, fallback, pool: p } = pool(4);
  p.sync(["total", "a", "b", "c"], cx);
  p.get("a").focus();
  p.sync(["total", "b", "c"], cx);
  p.sync(["total", "x", "b", "c"], cx);
  cx.run();
  assert.equal(p.focused(), "b");
  assert.equal(fallback.focused, false);
});
