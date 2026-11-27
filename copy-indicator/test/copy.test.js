import { test } from "node:test";
import assert from "node:assert/strict";
import { PILL, SHOW_MS, POLL_MS, OFFSET, pillAt, step } from "../mods/copy-indicator/copy.js";

const ACTIVE = { visible: true, active: true };

function reader(text) {
  const read = () => { read.count++; return text; };
  read.count = 0;
  return read;
}

test("with no baseline, the first read takes the clipboard as it is and shows nothing", () => {
  const read = reader("old");
  assert.deepEqual(step(null, ACTIVE, read), { seen: { text: "old" }, show: false });
  assert.equal(read.count, 1);
});

test("a clipboard that changed while Herdr is active is a copy", () => {
  assert.deepEqual(step({ text: "old" }, ACTIVE, reader("new")), { seen: { text: "new" }, show: true });
});

test("a clipboard that holds text after holding none is a copy", () => {
  assert.equal(step({ text: undefined }, ACTIVE, reader("new")).show, true);
});

test("an unchanged clipboard is not a copy", () => {
  assert.equal(step({ text: "same" }, ACTIVE, reader("same")).show, false);
});

test("a clipboard that lost its text is not a copy", () => {
  assert.deepEqual(step({ text: "old" }, ACTIVE, reader(undefined)), { seen: { text: undefined }, show: false });
});

test("a hidden window, an inactive one, or no window during a check reads nothing and forgets the baseline", () => {
  const read = reader("new");
  assert.deepEqual(step({ text: "old" }, { visible: false, active: true }, read), { seen: null, show: false });
  assert.deepEqual(step({ text: "old" }, { visible: true, active: false }, read), { seen: null, show: false });
  assert.deepEqual(step({ text: "old" }, null, read), { seen: null, show: false });
  assert.equal(read.count, 0);
});

test("after the window was inactive, another app's copy is taken as the new start, not shown", () => {
  const away = step({ text: "old" }, { visible: true, active: false }, reader("from another app"));
  assert.equal(step(away.seen, ACTIVE, reader("from another app")).show, false);
});

test("the pill opens just below and right of a known pointer", () => {
  const spec = pillAt({ x: 100, y: 50 });
  assert.deepEqual(spec.at, { x: 100 + OFFSET, y: 50 + OFFSET });
  assert.ok(OFFSET > 0);
  assert.equal(spec.kind, "window");
  assert.equal(spec.props.pill, true);
  assert.equal(PILL.at, "pointer");
});

test("with no pointer position known yet, the pill falls back to Herdr's pointer placement", () => {
  assert.equal(pillAt(null), PILL);
  assert.equal(pillAt(null).at, "pointer");
});

test("the pill shows for about 0.8 seconds, and the poll is faster than that", () => {
  assert.equal(SHOW_MS, 800);
  assert.ok(POLL_MS < SHOW_MS);
});
