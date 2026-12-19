import { test } from "node:test";
import assert from "node:assert/strict";
import { GAP, capsuleRoom, capsuleShift, headingRoom, sheetInset, windowInsets } from "../mods/sheet-tabs-browser/center.js";

const toolbar = (fields = {}) => ({ id: "tabs", type: "block", size: { px: 46 }, content: { mod: "sheet-tabs-browser", props: { style: "toolbar" } }, ...fields });

const glass = ({ sidebar = {}, root = {}, block = {}, after = [] } = {}) => ({
  id: "root",
  type: "row",
  ...root,
  children: [
    { id: "sidebar", type: "column", size: { px: 268 }, min: 44, max: 480, children: [], ...sidebar },
    { id: "work", type: "column", children: [
      toolbar(block),
      { id: "work-body", type: "row", children: [{ id: "main", type: "block", content: { tab: "active" } }] },
    ] },
    { id: "desktop-notifications", type: "block", size: { px: 0 }, content: { mod: "desktop-notifications" } },
    ...after,
  ],
});

test("the toolbar block in the Glass shape sits the sidebar's width from the window's left edge and at its right edge", () => {
  assert.deepEqual(windowInsets(glass()), { left: 268, right: 0 });
});

test("a hidden sidebar leaves the toolbar block at the window's left edge", () => {
  assert.deepEqual(windowInsets(glass({ sidebar: { hidden: true } })), { left: 0, right: 0 });
});

test("a sibling's width is held between its min and max", () => {
  assert.deepEqual(windowInsets(glass({ sidebar: { size: { px: 600 } } })), { left: 480, right: 0 });
  assert.deepEqual(windowInsets(glass({ sidebar: { size: { px: 20 } } })), { left: 44, right: 0 });
});

test("a fixed sibling after the toolbar's column counts on the right", () => {
  const after = [{ id: "dock", type: "block", size: { px: 90 }, content: { mod: "dock" } }];
  assert.deepEqual(windowInsets(glass({ after })), { left: 268, right: 90 });
});

test("a row's gap and divider count once beside each shown sibling", () => {
  assert.deepEqual(windowInsets(glass({ root: { gap: 8, divider: { width: 1, color: "border" } } })), { left: 268 + 9, right: 9 });
});

test("padding on the row and on the block itself counts on both sides", () => {
  assert.deepEqual(windowInsets(glass({ root: { padding: [4, 10] }, block: { padding: 6 } })), { left: 268 + 16, right: 16 });
});

test("the insets are unknown when a sibling's width is a share, when padding is not a number, or when the toolbar block is missing or not unique", () => {
  assert.equal(windowInsets(glass({ sidebar: { size: { weight: 1 } } })), null);
  assert.equal(windowInsets(glass({ sidebar: { size: undefined } })), null);
  assert.equal(windowInsets(glass({ root: { padding: "wide" } })), null);
  assert.equal(windowInsets(glass({ block: { content: { mod: "sheet-tabs-browser" } } })), null);
  assert.equal(windowInsets(glass({ after: [toolbar({ id: "tabs-2" })] })), null);
  assert.equal(windowInsets(null), null);
});

const withSheet = ({ margin = {}, body = {}, split = {}, sheet = {}, ...rest } = {}) => {
  const layout = glass(rest);
  layout.children[1].children[1] = { id: "work-body", type: "row", ...body, children: [
    { id: "sheet-left-margin", type: "row", size: { px: 10 }, children: [], ...margin },
    { id: "sheet-split", type: "row", ...split, children: [
      { id: "sheet", type: "row", children: [{ id: "main", type: "block", content: { tab: "active" } }], ...sheet },
    ] },
  ] };
  return layout;
};

test("the sheet's left edge is measured from the toolbar block's left edge inside it, through the rows the two share and the rows the sheet sits in", () => {
  assert.equal(sheetInset(withSheet({ margin: { hidden: true } })), 0);
  assert.equal(sheetInset(withSheet({ sidebar: { hidden: true } })), withSheet().children[1].children[1].children[0].size.px);
  assert.equal(sheetInset(withSheet({ margin: { hidden: true }, block: { padding: 6 } })), -6);
  assert.equal(sheetInset(withSheet({ body: { padding: [3, 5], gap: 4 }, split: { padding: 2 } })), 5 + 10 + 4 + 2);
  assert.equal(sheetInset(withSheet({ margin: { hidden: true }, sheet: { padding: 9 } })), 0);
});

test("the sheet's left edge is unknown when the layout has no sheet, the sheet is hidden, a sibling before it has a share width, or the toolbar's insets are unknown", () => {
  assert.equal(sheetInset(glass()), null);
  assert.equal(sheetInset(withSheet({ sheet: { hidden: true } })), null);
  assert.equal(sheetInset(withSheet({ split: { hidden: true } })), null);
  assert.equal(sheetInset(withSheet({ margin: { size: { weight: 1 } } })), null);
  assert.equal(sheetInset(withSheet({ body: { padding: "wide" } })), null);
  assert.equal(sheetInset(withSheet({ sidebar: { size: { weight: 1 } } })), null);
  assert.equal(sheetInset(null), null);
});

test("the insets are unknown when the toolbar block's own padding is not a number, plain or across an array", () => {
  assert.notEqual(windowInsets(glass({ block: { padding: [4, 6] } })), null);
  assert.equal(windowInsets(glass({ block: { padding: "wide" } })), null);
  assert.equal(windowInsets(glass({ block: { padding: [4, "x"] } })), null);
});

test("a hidden toolbar block has no insets", () => {
  assert.equal(windowInsets(glass({ block: { hidden: true } })), null);
});

const row = { width: 1400, left: 11, right: 12, lead: 220, trail: 122, capsule: 300 };
const first = ({ left, lead }) => left + (lead ? lead + GAP : 0) + GAP;
const last = ({ width, right, trail, capsule }) => width - right - (trail ? trail + GAP : 0) - GAP - capsule;
const startOf = (r, shift) => first(r) + (last(r) - first(r) - Math.abs(shift)) / 2 + Math.max(shift, 0);
const windowStart = (r, insets) => (insets.left + r.width + insets.right) / 2 - insets.left - r.capsule / 2;

test("with room, the capsule's margin puts its center on the window's center", () => {
  for (const insets of [{ left: 268, right: 0 }, { left: 0, right: 0 }, { left: 0, right: 200 }]) {
    const shift = capsuleShift({ ...row, insets });
    assert.notEqual(shift, 0, JSON.stringify(insets));
    assert.equal(startOf(row, shift), windowStart(row, insets), JSON.stringify(insets));
  }
});

test("when the window's center would put the capsule over the title, the capsule stops beside the title", () => {
  const narrow = { ...row, width: 1000 };
  const insets = { left: 268, right: 0 };
  assert.ok(windowStart(narrow, insets) < first(narrow));
  assert.equal(startOf(narrow, capsuleShift({ ...narrow, insets })), first(narrow));
});

test("when the window's center would put the capsule over the buttons, the capsule stops beside the buttons", () => {
  const insets = { left: 0, right: 900 };
  assert.ok(windowStart(row, insets) > last(row));
  assert.equal(startOf(row, capsuleShift({ ...row, insets })), last(row));
  assert.equal(capsuleShift({ ...row, insets }), 687);
});

test("without a title or buttons, the capsule may come as close as one gap to the row's edges", () => {
  const bare = { ...row, lead: 0, trail: 0 };
  assert.equal(startOf(bare, capsuleShift({ ...bare, insets: { left: 2000, right: 0 } })), bare.left + GAP);
  assert.equal(startOf(bare, capsuleShift({ ...bare, insets: { left: 0, right: 2000 } })), bare.width - bare.right - GAP - bare.capsule);
});

test("the capsule keeps no margin when it fills the room, before it is measured, or when the insets are unknown", () => {
  const insets = { left: 268, right: 0 };
  assert.equal(capsuleShift({ ...row, capsule: 1200, insets }), 0);
  assert.equal(capsuleShift({ ...row, width: Infinity, insets }), 0);
  for (const key of ["lead", "trail", "capsule"]) assert.equal(capsuleShift({ ...row, [key]: undefined, insets }), 0, key);
  assert.equal(capsuleShift({ ...row, insets: null }), 0);
});

test("the capsule's room runs from one gap past the title to one gap before the buttons, and a capsule that fills it keeps no margin", () => {
  for (const r of [row, { ...row, lead: 0 }, { ...row, trail: 0 }]) {
    assert.equal(capsuleRoom(r), last(r) + r.capsule - first(r), JSON.stringify(r));
    assert.equal(capsuleShift({ ...r, capsule: capsuleRoom(r), insets: { left: 268, right: 0 } }), 0, JSON.stringify(r));
  }
});

test("the capsule's room is unknown while the title or the buttons are not measured", () => {
  for (const key of ["lead", "trail"]) {
    for (const value of [undefined, NaN]) assert.ok(!Number.isFinite(capsuleRoom({ ...row, [key]: value })), `${key}: ${value}`);
  }
});

test("a heading as wide as its room ends two gaps before the capsule, and the capsule still centers on the window", () => {
  for (const insets of [{ left: 268, right: 0 }, { left: 0, right: 0 }, { left: 0, right: 200 }]) {
    const room = headingRoom({ ...row, insets });
    const filled = { ...row, lead: room };
    assert.ok(room > row.lead, JSON.stringify(insets));
    assert.equal(startOf(filled, capsuleShift({ ...filled, insets })), windowStart(row, insets), JSON.stringify(insets));
    assert.equal(windowStart(row, insets) - (row.left + room), 2 * GAP, JSON.stringify(insets));
  }
});

test("when the window's center would put the capsule over the buttons, the heading's room ends two gaps before where the capsule stops", () => {
  const insets = { left: 0, right: 2000 };
  const room = headingRoom({ ...row, insets });
  assert.equal(last(row) - (row.left + room), 2 * GAP);
  assert.equal(headingRoom({ ...row, trail: 0, insets }) - room, row.trail + GAP);
});

test("with unknown insets the heading's room ends two gaps before a capsule centered on the row", () => {
  const room = headingRoom({ ...row, insets: null });
  assert.equal(room, headingRoom({ ...row, insets: { left: 0, right: 0 } }));
  assert.equal(windowStart(row, { left: 0, right: 0 }) - (row.left + room), 2 * GAP);
});

test("the heading's room never grows as the capsule grows, and falls by half the growth while the capsule centers on the window", () => {
  for (const insets of [{ left: 268, right: 0 }, { left: 0, right: 0 }, { left: 0, right: 2000 }]) {
    const rooms = [100, 200, 300, 400, 600].map((capsule) => headingRoom({ ...row, insets, capsule }));
    rooms.slice(1).forEach((room, i) => assert.ok(room <= rooms[i], JSON.stringify(insets)));
  }
  const insets = { left: 268, right: 0 };
  assert.equal(headingRoom({ ...row, insets }) - headingRoom({ ...row, insets, capsule: row.capsule + 40 }), 20);
});

test("the heading's room is unknown while the row, the buttons or the capsule are not measured", () => {
  for (const [key, value] of [["width", Infinity], ["trail", undefined], ["capsule", undefined], ["capsule", NaN]]) {
    assert.ok(!Number.isFinite(headingRoom({ ...row, [key]: value, insets: { left: 268, right: 0 } })), `${key}: ${value}`);
  }
});
